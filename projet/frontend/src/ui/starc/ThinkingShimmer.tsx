/**
 * ThinkingShimmer — « Jako réfléchit… » balayé par un dégradé lumineux
 * (porté de starc007/ui-components `motion/text-shimmer` +
 * `agents/loading-states/thinking-shimmer`). Remplace les 3 points.
 */
import "./starc.css";

export default function ThinkingShimmer({ label = "Jako réfléchit…" }: { label?: string }) {
  return (
    <div className="bubble typing" role="status" aria-live="polite">
      <span className="shimmer-text">{label}</span>
    </div>
  );
}
