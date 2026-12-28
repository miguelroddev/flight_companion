import { Link } from "react-router";

import logo from "/flight-companion.svg";

import "./HomePage.css";
import "./PrivacyPage.css";

const CONTACT_EMAIL = "info@miguelrodrigues.dev";

// Keep in step with what the site really does: any new outside service,
// analytics, cookie or browser storage has to be added here.
function PrivacyPage() {
  return (
    <div className="landing">
      <header className="landing-nav">
        <Link to="/" className="landing-brand">
          <img src={logo} alt="" />
          Flight Companion
        </Link>
        <nav aria-label="Main navigation">
          <Link to="/map">Explore map</Link>
          <Link to="/play">Route game</Link>
        </nav>
      </header>

      <main className="privacy">
        <h1>Privacy</h1>
        <p className="privacy-updated">Last updated 28 December 2026</p>
        <p>
          Flight Companion has no accounts, cookies, ads or analytics, and it saves
          nothing on your device.
        </p>

        <h2>Who runs this site</h2>
        <p>
          Miguel Rodrigues, as a personal project. For any privacy question, write to{" "}
          <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
        </p>

        <h2>What data is involved</h2>
        <p>
          To load any website, your browser sends your IP address and technical details
          such as the page you asked for and the browser you use. Two services receive them
          here:
        </p>
        <ul>
          <li>
            <strong>Cloudflare</strong> hosts the site and protects it from abuse. It keeps
            technical logs of requests for a few days, used only to fix problems.{" "}
            <a href="https://www.cloudflare.com/privacypolicy/">Cloudflare's privacy policy</a>
          </li>
          <li>
            <strong>CARTO</strong> provides the background map on the map and game pages,
            which your browser downloads directly from them.{" "}
            <a href="https://carto.com/privacy">CARTO's privacy policy</a>
          </li>
        </ul>
        <p>
          The legal basis is legitimate interest: without this data the site could not be
          shown to you or kept secure. Both services may process it outside the European
          Union, including in the United States. Their policies explain how it is protected
          and how long they keep it.
        </p>

        <h2>Your rights</h2>
        <p>
          You can ask for access to your personal data, or for it to be corrected, deleted
          or restricted, and you can object to its use. With no accounts, there is usually
          nothing here that identifies you. You can also complain to your data protection
          authority, which in Portugal is the <a href="https://www.cnpd.pt/">CNPD</a>.
        </p>
      </main>

      <footer className="landing-footer">
        <img src={logo} alt="" />
        Flight Companion
      </footer>
    </div>
  );
}

export default PrivacyPage;
