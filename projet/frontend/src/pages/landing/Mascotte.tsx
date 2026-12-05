import "./fonts.css";
import Jako, { type JakoMood } from "../../ui/Jako";

const MOODS: JakoMood[] = ["idle", "speaking", "listening", "thinking", "sleeping", "happy", "alert"];
/** Brand sheet for the mascot (route /mascotte). */
export default function Mascotte() {
  return (
    <div style={{ background: "#FAF6EE", minHeight: "100vh", padding: 32, color: "#171C2B", fontFamily: "system-ui" }}>
      <h1 style={{ fontFamily: "Bricolage Grotesque Variable, sans-serif", fontWeight: 700, fontSize: 48, margin: "0 0 24px" }}>Jako — planche d'humeurs</h1>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(260px,1fr))", gap: 24 }}>
        {MOODS.map((m) => (
          <figure key={m} style={{ margin: 0, textAlign: "center", background: "#fff", borderRadius: 24, padding: 16 }}>
            <Jako mood={m} size={240} />
            <figcaption style={{ marginTop: 8, fontWeight: 600 }}>{m}</figcaption>
          </figure>
        ))}
      </div>
    </div>
  );
}
