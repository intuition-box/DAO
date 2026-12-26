import { redirect } from "react-router";

/**
 * Every claim to vote on, in one list, was a page. Each is on its quest's page
 * now, and so is the way to take back a stake on it whatever the quest's stage
 * (left-stakes.tsx), so its links land on the quests.
 */
export function loader() {
  return redirect("/quests", 301);
}
