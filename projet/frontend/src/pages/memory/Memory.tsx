import { useParams } from "react-router-dom";
import DocView from "./DocView";
import Library from "./Library";

export default function Memory() {
  const { docId } = useParams();
  return docId ? <DocView docId={docId} /> : <Library />;
}
