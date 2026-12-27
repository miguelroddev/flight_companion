import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";

import GameMap, { type GameMapHandle } from "../features/game/GameMap";
import { GamepadIcon } from "../features/game/icons";
import {
  GameOver,
  GamePlay,
  GameSetup,
  type GameEnding,
  type GameSettings,
} from "../features/game/GamePanel";
import {
  fetchAirports,
  fetchBestGameRoute,
  fetchConnectedAirports,
  fetchGamePuzzle,
  fetchGameScore,
  fetchRoute,
  NO_FILTERS,
  type Airport,
  type Difficulty,
  type GamePuzzle,
} from "../api/flights";
import logo from "/flight-companion.svg";

import "./MapPage.css";
import "./GamePage.css";

const NO_AIRPORTS: Airport[] = [];

const DIFFICULTY_IDS: readonly string[] = ["easy", "medium", "hard"];

function placeName(airport: Airport) {
  return airport.city || airport.name;
}

// The route game: get from one airport to another with no direct flight
// between them, a flight at a time, picked on the map. Scored on arrival
// against the best route there is (worker/game.ts).
//
// /play?difficulty=medium&seed=123 opens that puzzle straight away, which is
// how a shared result links back to the same game.
//
// active: on screen. The page stays mounted, hidden, while the explore map is
// open (App.tsx), so a game in progress is still there on return.
function GamePage({ active }: { active: boolean }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [airports, setAirports] = useState<Airport[]>([]);
  const [settings, setSettings] = useState<GameSettings>({ difficulty: "medium", hints: false });

  const [puzzle, setPuzzle] = useState<GamePuzzle | null>(null);
  const [loadingPuzzle, setLoadingPuzzle] = useState(false);
  const [setupError, setSetupError] = useState<string | null>(null);

  // Flown so far, departure first
  const [path, setPath] = useState<Airport[]>([]);
  // Flights tried that do not exist, when playing without hints
  const [misses, setMisses] = useState(0);
  const [ending, setEnding] = useState<GameEnding | null>(null);
  // Feedback on the last move, or an error, shown in the panel
  const [message, setMessage] = useState<string | null>(null);
  // Checking a flight, scoring, or fetching the best route
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetchAirports(NO_FILTERS, controller.signal)
      .then(setAirports)
      .catch((error) => {
        if (!controller.signal.aborted) console.error(error);
      });
    return () => controller.abort();
  }, []);

  async function startGame(difficulty: Difficulty, pick: { daily: true } | { seed: number | null }) {
    setLoadingPuzzle(true);
    setSetupError(null);
    try {
      const next = await fetchGamePuzzle(difficulty, pick);
      setPuzzle(next);
      setPath([next.departure]);
      setMisses(0);
      setEnding(null);
      setMessage(null);
      setSettings((current) => ({ ...current, difficulty: next.difficulty }));
      setSearchParams({ difficulty: next.difficulty, seed: String(next.seed) }, { replace: true });
    } catch (error) {
      console.error(error);
      setSetupError("Couldn't find a route to play. Please try again.");
    } finally {
      setLoadingPuzzle(false);
    }
  }

  // The puzzle a link names: a shared result's ?difficulty=medium&seed=123,
  // or the landing page's ?difficulty=medium&daily=1 for today's. Followed
  // whenever the page comes into view with one, as it stays mounted between
  // visits (App.tsx), unless that puzzle is already the one being played.
  // The last link followed is kept in a ref rather than state, so StrictMode
  // running the effect twice does not deal it twice.
  const linkFollowed = useRef<string | null>(null);
  useEffect(() => {
    if (!active) return;
    const difficulty = searchParams.get("difficulty");
    if (!difficulty || !DIFFICULTY_IDS.includes(difficulty)) return;

    const daily = searchParams.get("daily") === "1";
    const seedParam = searchParams.get("seed");
    const seed = Number(seedParam);
    if (!daily && !(seedParam && Number.isInteger(seed) && seed >= 0)) return;

    const link = daily ? `${difficulty}-daily` : `${difficulty}-${seed}`;
    const playing =
      puzzle !== null &&
      puzzle.difficulty === difficulty &&
      (daily ? puzzle.daily !== null : puzzle.seed === seed);
    if (playing || linkFollowed.current === link) {
      linkFollowed.current = link;
      return;
    }
    linkFollowed.current = link;
    void startGame(difficulty as Difficulty, daily ? { daily: true } : { seed });
    // startGame is a plain function, new each render; the link is what counts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, searchParams, puzzle]);

  // Back from the explore map, whose links know nothing of the game, the
  // address names the puzzle in progress again, so a reload or a copied link
  // still opens it.
  useEffect(() => {
    if (!active || !puzzle) return;
    const difficulty = puzzle.difficulty;
    const seed = String(puzzle.seed);
    if (searchParams.get("difficulty") === difficulty && searchParams.get("seed") === seed) return;
    setSearchParams({ difficulty, seed }, { replace: true });
  }, [active, puzzle, searchParams, setSearchParams]);

  const gameMap = useRef<GameMapHandle>(null);
  const resetView = () => gameMap.current?.resetView();

  const current = path.at(-1) ?? null;
  const currentIata = current?.iata;
  const arrived = puzzle !== null && currentIata === puzzle.arrival.iata;
  const wantOptions = puzzle !== null && settings.hints && ending === null && !arrived;

  // Where the player can fly from where it is, when hints are on. Tagged with
  // the airport it was fetched for, so a slow answer never shows elsewhere.
  const [optionsResult, setOptionsResult] = useState<{
    iata: string;
    airports: Airport[];
  } | null>(null);

  useEffect(() => {
    if (!wantOptions || !currentIata) return;
    const controller = new AbortController();
    fetchConnectedAirports(currentIata, "outbound", NO_FILTERS, controller.signal)
      .then((airports) => setOptionsResult({ iata: currentIata, airports }))
      .catch((error) => {
        if (controller.signal.aborted) return;
        console.error(error);
        setMessage("Couldn't load the flights from here. Please try again.");
      });
    return () => controller.abort();
  }, [wantOptions, currentIata]);

  const optionsLoading = wantOptions && optionsResult?.iata !== currentIata;

  // Every flight from here, airports already on the route included: going
  // back to one is another flight (see handlePick), bar the one just flown
  // from, which takes that flight back.
  const options = useMemo(() => {
    if (!settings.hints) return null;
    if (!wantOptions || optionsLoading) return NO_AIRPORTS;
    return optionsResult?.airports ?? NO_AIRPORTS;
  }, [settings.hints, wantOptions, optionsLoading, optionsResult]);

  async function score(route: Airport[]) {
    setBusy(true);
    setMessage(null);
    try {
      const result = await fetchGameScore(route.map((airport) => airport.iata));
      setEnding({ kind: "finished", ...result });
    } catch (error) {
      console.error(error);
      setMessage("Couldn't score your route. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  function fly(airport: Airport) {
    const next = [...path, airport];
    setPath(next);
    setMessage(null);
    if (airport.iata === puzzle?.arrival.iata) void score(next);
  }

  async function handlePick(airport: Airport) {
    if (!puzzle || !current || ending || busy || arrived) return;

    // Back to the airport just flown from: that one flight is taken back,
    // as Undo would. Any other airport already on the route is simply the
    // next flight, so a loop (Lisbon, Madrid, Paris, Lisbon) is flown like
    // any route, never cut back to where it started.
    if (airport.iata === path.at(-2)?.iata) {
      setPath(path.slice(0, -1));
      setMessage(null);
      return;
    }
    // Where the player already is: nowhere to fly.
    if (airport.iata === current.iata) return;

    if (path.length - 1 >= puzzle.maxFlights) {
      setMessage(`That's all ${puzzle.maxFlights} flights. Undo one to try another way.`);
      return;
    }

    if (options) {
      // Until they arrive, nothing can be told apart from a missing flight.
      if (optionsLoading) return;
      if (options.some((option) => option.iata === airport.iata)) fly(airport);
      else setMessage(`No flight from ${placeName(current)} to ${placeName(airport)}.`);
      return;
    }

    setBusy(true);
    try {
      const route = await fetchRoute(current.iata, airport.iata, NO_FILTERS);
      if (route) {
        fly(airport);
      } else {
        setMisses((count) => count + 1);
        setMessage(`No flight from ${placeName(current)} to ${placeName(airport)}.`);
      }
    } catch (error) {
      console.error(error);
      setMessage("Couldn't check that flight. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function giveUp() {
    if (!puzzle) return;
    setBusy(true);
    setMessage(null);
    try {
      const best = await fetchBestGameRoute(puzzle.departure.iata, puzzle.arrival.iata);
      setEnding({ kind: "gave-up", best });
    } catch (error) {
      console.error(error);
      setMessage("Couldn't load the best route. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  function changeSettings() {
    setPuzzle(null);
    setPath([]);
    setEnding(null);
    setMessage(null);
    setSearchParams({}, { replace: true });
  }

  let panel;
  if (!puzzle) {
    panel = (
      <GameSetup
        settings={settings}
        onChange={setSettings}
        onDaily={() => startGame(settings.difficulty, { daily: true })}
        onRandom={() => startGame(settings.difficulty, { seed: null })}
        loading={loadingPuzzle}
        error={setupError}
      />
    );
  } else if (ending) {
    panel = (
      <GameOver
        // A fresh panel per game, so "Copied!" does not carry over.
        key={`${puzzle.difficulty}-${puzzle.seed}`}
        puzzle={puzzle}
        ending={ending}
        misses={misses}
        onNewGame={() => startGame(puzzle.difficulty, { seed: null })}
        onChangeSettings={changeSettings}
        onResetView={resetView}
      />
    );
  } else {
    panel = (
      <GamePlay
        puzzle={puzzle}
        path={path}
        hints={settings.hints}
        misses={misses}
        airports={airports}
        message={message}
        busy={busy}
        onPick={handlePick}
        onUndo={() => {
          setPath(path.slice(0, -1));
          setMessage(null);
        }}
        onRestart={() => {
          setPath(path.slice(0, 1));
          setMessage(null);
        }}
        onGiveUp={giveUp}
        onScore={arrived && !busy ? () => score(path) : null}
        onResetView={resetView}
      />
    );
  }

  return (
    <main className="game-page">
      <GameMap
        ref={gameMap}
        airports={airports}
        arrival={puzzle?.arrival ?? null}
        path={ending?.kind === "finished" ? ending.route.airports : path}
        options={options}
        bestPath={ending?.best.airports ?? null}
        onAirportClick={puzzle && !ending && !arrived ? handlePick : null}
        active={active}
      />

      <div className="game-overlay">
        <nav className="explore-nav" aria-label="Main navigation">
          <Link className="navbar-brand" to="/">
            <img src={logo} alt="" className="navbar-logo" />
            Flight Companion
          </Link>
          <h1 className="game-navbar-title">
            <GamepadIcon />
            Route game
          </h1>
          <Link className="navbar-link" to="/map">
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3zM9 3v15M15 6v15" />
            </svg>
            Explore map
          </Link>
        </nav>

        {panel}
      </div>
    </main>
  );
}

export default GamePage;
