import type { ReactNode } from "react";

import type { Airport } from "../../api/flights";

// One end of the pass: the code large, the place beneath it. The city reads
// better than the full airport name, which goes in the tooltip instead.
function Endpoint({ airport, align }: { airport: Airport; align: "start" | "end" }) {
  return (
    <div className={`route-endpoint route-endpoint--${align}`} title={airport.name}>
      <span className="route-endpoint-code">{airport.iata}</span>
      <span className="route-endpoint-place">{airport.city || airport.name}</span>
    </div>
  );
}

type RoutePassProps = {
  departure: Airport;
  arrival: Airport;
  // Above the flight path, e.g. the duration
  above: ReactNode;
  // Below it, e.g. the distance
  below: ReactNode;
};

// The header of a route panel, read like a boarding pass: origin and
// destination codes at the ends, the flight between them.
function RoutePass({ departure, arrival, above, below }: RoutePassProps) {
  return (
    <div className="route-pass">
      <Endpoint airport={departure} align="start" />

      <div className="route-pass-middle">
        <span className="route-pass-duration">{above}</span>
        <svg width="94" height="22" viewBox="0 0 94 22" aria-hidden="true">
          <path d="M1 17Q18 11 34 10M60 10Q76 11 93 17"
            fill="none" stroke="#a8d7ff" strokeWidth="1.5" strokeDasharray="3 3" />
          <path fill="currentColor" d="M57 10q0 1.6-3 1.6h-4L45 20h-2l2-8.5-5-.5-2 3h-1l.6-4-.6-4h1l2 3 5-.5L43 0h2l5 8.4h4q3 0 3 1.6Z" />
        </svg>
        <span className="route-pass-distance">{below}</span>
      </div>

      <Endpoint airport={arrival} align="end" />
    </div>
  );
}

export default RoutePass;
