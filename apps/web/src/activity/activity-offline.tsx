import { ViewNote } from "@/components/view";

/** What the activity says when it can't be read. */
export function ActivityOffline() {
  return (
    <ViewNote isAlert title="Activity is unavailable right now">
      Check your connection and refresh the page.
    </ViewNote>
  );
}
