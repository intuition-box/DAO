import type { FeedStatus } from "./use-activity-feed";

const STATUS: Record<FeedStatus, { label: string; dot: string }> = {
  connecting: { label: "Connecting…", dot: "bg-subtle" },
  live: { label: "Live", dot: "bg-primary motion-safe:animate-pulse" },
  polling: { label: "Updating every 10s", dot: "bg-info" },
  error: { label: "Offline", dot: "bg-danger" },
};

export interface LiveStatusProps {
  status: FeedStatus;
}

/** Whether the activity comes in by itself, beside its title. */
export function LiveStatus({ status }: LiveStatusProps) {
  const { label, dot } = STATUS[status];
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted">
      <span className={`size-1.5 rounded-full ${dot}`} aria-hidden />
      {label}
    </span>
  );
}
