import { useEffect, useLayoutEffect, useRef, useState } from "react";

import {
  fetchRoute,
  type Airport,
  type Itineraries,
  type Itinerary,
  type Route,
  type RouteFilters,
} from "../../api/flights";
import { haversineDistanceKm } from "../../data/geo";
import AirlineServices from "./AirlineServices";
import { formatDuration } from "./formatDuration";
import RoutePass from "./RoutePass";

import "../../styles/sheet.css";
import "./RouteInfoPanel.css";
import "./ConnectionsPanel.css";

type ConnectionsPanelProps = {
  departureAirport: Airport;
  arrivalAirport: Airport;
  // null while the search runs
  result: Itineraries | null;
  failed: boolean;
  filters: RouteFilters;
  filtersActive: boolean;
  selectedIndex: number | null;
  onSelect: (index: number | null) => void;
  // Given on phones, where the panel fills the screen and needs a way out.
  onClose?: () => void;
};

function placeName(airport: Airport) {
  return airport.city || airport.name;
}

// One leg of the chosen itinerary, with the airlines that fly it, fetched
// when the card appears.
function LegCard({
  number,
  from,
  to,
  minutes,
  filters,
}: {
  number: number;
  from: Airport;
  to: Airport;
  minutes: number;
  filters: RouteFilters;
}) {
  const [leg, setLeg] = useState<{ route: Route | null; failed: boolean } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchRoute(from.iata, to.iata, filters, controller.signal)
      .then((route) => setLeg({ route, failed: false }))
      .catch((error) => {
        if (controller.signal.aborted) return;
        console.error(error);
        setLeg({ route: null, failed: true });
      });
    return () => controller.abort();
  }, [from.iata, to.iata, filters]);

  return (
    <article className="connection-leg">
      <header className="connection-leg-header">
        <span className="connection-leg-number">{number}</span>
        <span className="connection-leg-route" title={`${from.name} → ${to.name}`}>
          <strong>{from.iata}</strong>
          <span className="connection-leg-arrow" aria-hidden="true">→</span>
          <strong>{to.iata}</strong>
          <span className="connection-leg-places">
            {placeName(from)} to {placeName(to)}
          </span>
        </span>
        <span className="connection-leg-time">{formatDuration(minutes)}</span>
      </header>

      {leg === null && <p className="connections-status">Loading airlines…</p>}
      {leg?.failed && <p className="connections-status">Couldn't load the airlines.</p>}
      {leg?.route && <AirlineServices services={leg.route.services} />}
    </article>
  );
}

function ItineraryOption({
  itinerary,
  fastest,
  onClick,
}: {
  itinerary: Itinerary;
  fastest: boolean;
  onClick: () => void;
}) {
  return (
    <li>
      <button type="button" className="connection-option" onClick={onClick}>
        <span className="connection-via">
          {itinerary.via.map((airport) => (
            <span key={airport.iata} className="connection-stop" title={airport.name}>
              <span className="connection-stop-code">{airport.iata}</span>
              <span className="connection-stop-city">{placeName(airport)}</span>
            </span>
          ))}
        </span>
        <span className="connection-time">
          {formatDuration(itinerary.totalMinutes)}
          {fastest && <span className="connection-fastest">Fastest</span>}
        </span>
        <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
          <path d="m6 3 5 5-5 5" stroke="currentColor" strokeWidth="1.6" fill="none" />
        </svg>
      </button>
    </li>
  );
}

function ConnectionsPanel({
  departureAirport,
  arrivalAirport,
  result,
  failed,
  filters,
  filtersActive,
  selectedIndex,
  onSelect,
  onClose,
}: ConnectionsPanelProps) {
  const distanceKm = Math.round(haversineDistanceKm(departureAirport, arrivalAirport));
  const itineraries = result?.itineraries ?? [];
  const selected = selectedIndex === null ? null : itineraries[selectedIndex];
  const stops = result?.stops ?? null;

  const listRef = useRef<HTMLUListElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const previous = useRef<{ index: number; scroll: number } | null>(null);

  useLayoutEffect(() => {
    if (selected) {
      backRef.current?.focus({ preventScroll: true });
    } else if (previous.current && listRef.current) {
      const { scroll, index } = previous.current;
      listRef.current.scrollTop = scroll;
      listRef.current.querySelectorAll("button")[index]?.focus({ preventScroll: true });
      previous.current = null;
    } else if (!result) {
      previous.current = null;
    }
  }, [selected, result]);

  const passAbove = failed
    ? "Unavailable"
    : result === null
      ? "Searching…"
      : stops === null
        ? "No route"
        : `${stops} ${stops === 1 ? "stop" : "stops"}`;
  const passBelow = selected
    ? formatDuration(selected.totalMinutes)
    : itineraries.length
      ? `from ${formatDuration(itineraries[0].totalMinutes)}`
      : `${distanceKm.toLocaleString("en-US")} km`;

  return (
    <section className="route-info-panel connections-panel" aria-label="Connections">
      {onClose && (
        <div className="sheet-header">
          <h2 className="sheet-title">Connections</h2>
          <button
            type="button"
            className="sheet-close"
            aria-label="Close connections"
            onClick={onClose}
          >
            ×
          </button>
        </div>
      )}

      <RoutePass
        departure={departureAirport}
        arrival={arrivalAirport}
        above={passAbove}
        below={passBelow}
      />

      {stops === null && (
        <div className="route-airlines">
          {failed && <p className="connections-status">Couldn't search for connections.</p>}

          {result === null && !failed && (
            <p className="connections-status">Looking for connections…</p>
          )}

          {result !== null && (
            <div className="connections-empty">
              <strong>No route with two stops or fewer</strong>
              <p>
                We couldn't find a way to fly from {placeName(departureAirport)} to{" "}
                {placeName(arrivalAirport)} with up to two stops.
                {filtersActive && " Loosening your filters may help."}
              </p>
            </div>
          )}
        </div>
      )}

      {stops !== null && !selected && (
        <>
          <div className="connections-header">
            <h2 className="route-airlines-title">
              {itineraries.length} {itineraries.length === 1 ? "connection" : "connections"}
            </h2>
          </div>
          <ul className="connection-options" data-stops={stops} ref={listRef}>
            {itineraries.map((itinerary, index) => (
              <ItineraryOption
                key={itinerary.via.map((airport) => airport.iata).join("-")}
                itinerary={itinerary}
                fastest={itineraries.length > 1 && itinerary.totalMinutes === itineraries[0].totalMinutes}
                onClick={() => {
                  previous.current = { index, scroll: listRef.current?.scrollTop ?? 0 };
                  onSelect(index);
                }}
              />
            ))}
          </ul>
        </>
      )}

      {selected && (
        <>
          <div className="connections-header">
            <button type="button" ref={backRef} className="route-action" onClick={() => onSelect(null)}>
              <svg width="16" height="16" viewBox="0 0 16 16" stroke="currentColor"
                fill="none" strokeWidth="1.5" aria-hidden="true">
                <path d="M14 8H2m5-5L2 8l5 5" />
              </svg>
              All connections
            </button>
          </div>
          <div className="connection-legs">
            <h2 className="route-airlines-title">Via {selected.via.map(placeName).join(" → ")}</h2>
            {[departureAirport, ...selected.via].map((from, index, starts) => {
              const to = starts[index + 1] ?? arrivalAirport;
              return (
                <LegCard
                  key={`${from.iata}-${to.iata}`}
                  number={index + 1}
                  from={from}
                  to={to}
                  minutes={selected.legMinutes[index]}
                  filters={filters}
                />
              );
            })}
          </div>
        </>
      )}
      {stops !== null && (
        <p className="connections-note">
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
            <circle cx="8" cy="8" r="6.5" />
            <path d="M8 7v4M8 4.5V6" strokeWidth="1.5" />
          </svg>
          Flight time excludes layovers
        </p>
      )}
    </section>
  );
}

export default ConnectionsPanel;
