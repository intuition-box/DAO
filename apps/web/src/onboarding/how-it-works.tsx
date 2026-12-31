import {
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";

import {
  DELEGATE_CLOSES,
  DELEGATE_OPENS,
} from "@intuition-box/core/delegation/quest-vote-enforcer";
import { Button } from "@waveso/ui/button";

import { ButtonLink } from "@/components/button-link";
import { useComposerHref } from "@/components/use-composer-href";
import { useHydrated } from "@/lib/use-hydrated";
import { useMediaQuery } from "@/lib/use-media-query";

import { VoteFlowScene } from "./vote-flow-scene";
import { VOTE_FLOW_STEPS } from "./vote-flow-steps";

const DAY = 86_400n;
/** A quest runs a week (home page: "One quest a week"); the two offsets come from the enforcer. */
const QUEST_DAYS = 7;
const OPENS_DAY = Number(DELEGATE_OPENS / DAY);
const CLOSES_DAYS = Number(DELEGATE_CLOSES / DAY);

const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;

/** A quest's week, cut where the enforcer opens and closes the delegates' window. */
function WeekTimeline() {
  const phases = [
    {
      span: OPENS_DAY,
      title: "You vote",
      sub: `Days 1 to ${OPENS_DAY}`,
      cls: "bg-secondary text-contrast",
    },
    {
      span: QUEST_DAYS - OPENS_DAY - CLOSES_DAYS,
      title: "Your delegates vote for you",
      sub: `Days ${OPENS_DAY + 1} to ${QUEST_DAYS - CLOSES_DAYS}`,
      cls: "bg-primary/20 text-primary",
    },
    {
      span: CLOSES_DAYS,
      title: "You only",
      sub: CLOSES_DAYS === 1 ? "Last day" : `Last ${days(CLOSES_DAYS)}`,
      cls: "bg-secondary text-contrast",
    },
  ];
  return (
    <div>
      <ol className="flex w-full gap-1.5" aria-label="The phases of a quest">
        {phases.map((p) => (
          <li
            key={p.title}
            style={{ flexGrow: p.span, flexBasis: 0 }}
            className={`min-w-0 rounded-lg px-3 py-3 ${p.cls}`}
          >
            <span className="block text-sm leading-snug font-medium">
              {p.title}
            </span>
            <span className="mt-0.5 block font-mono text-xs opacity-70">
              {p.sub}
            </span>
          </li>
        ))}
      </ol>
      <div aria-hidden className="mt-1.5 flex gap-1.5">
        {Array.from({ length: QUEST_DAYS }, (_, i) => (
          <span key={i} className="h-1 flex-1 rounded-full bg-secondary" />
        ))}
      </div>
    </div>
  );
}

/** What a quest is, as a ledger: the few numbers that define it. */
function QuestFacts() {
  const rows = [
    ["Every week", "one quest"],
    ["Open to", "anyone in the community"],
    ["Reward", "$250"],
    ["Shared between", "the top three entries"],
    ["Decided by", "members, one vote each"],
  ];
  return (
    <dl className="divide-y divide-line">
      {rows.map(([k, v]) => (
        <div
          key={k}
          className="flex items-baseline justify-between gap-4 py-2.5"
        >
          <dt className="text-sm text-muted">{k}</dt>
          <dd className="text-right font-medium text-contrast">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** What the DAO's members decide: one vote is open, the rest is theirs to open. */
function DaoAreas() {
  const areas = [
    ["Quests", "Which work wins each week’s reward", true],
    ["Values", "What Intuition Box stands for", false],
    ["Members", "Who is one of us", false],
    ["Budget", "How each month’s funding is split", false],
    ["Treasury", "What the DAO holds, and what leaves it", false],
    ["DAO rules", "How we decide, and how that changes", false],
  ] as const;
  // opens the composer over this page; the type can be changed there
  const proposeHref = useComposerHref("quest");
  return (
    <div>
      <ul className="divide-y divide-line">
        {areas.map(([name, what, open]) => (
          <li
            key={name}
            className="flex items-baseline justify-between gap-4 py-2.5"
          >
            <span>
              <span className="font-medium text-contrast">{name}</span>
              <span className="block text-sm text-muted">{what}</span>
            </span>
            {open && (
              <span className="shrink-0 rounded-full border border-primary/40 bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary">
                Voting now
              </span>
            )}
          </li>
        ))}
      </ul>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="text-sm text-subtle">
          Members decide what we vote on next.
        </p>
        <ButtonLink to={proposeHref} variant="outline" size="sm">
          Propose an idea
        </ButtonLink>
      </div>
    </div>
  );
}

/**
 * One classic way to decide together: five members on the left, the decision
 * on the right, through one representative when `rep`. Then what it gives and
 * what it costs.
 */
function ClassicWay({
  rep,
  pros,
  cons,
}: {
  rep: boolean;
  pros: string[];
  cons: string[];
}) {
  const ys = [14, 32, 50, 68, 86];
  const list = (title: string, items: string[], mark: string, cls: string) => (
    <div>
      <h4 className="text-xs font-medium tracking-widest text-subtle uppercase">
        {title}
      </h4>
      <ul className="mt-2 space-y-2">
        {items.map((item) => (
          <li
            key={item}
            className="flex gap-2.5 text-sm leading-snug text-contrast"
          >
            <span aria-hidden className={`mt-px font-mono ${cls}`}>
              {mark}
            </span>
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
  return (
    <div>
      <svg
        viewBox="0 0 160 100"
        aria-hidden
        className="block h-auto w-full max-w-50 text-contrast"
      >
        <g
          fill="none"
          stroke="currentColor"
          strokeOpacity={0.45}
          strokeWidth={1.2}
        >
          {ys.map((y) => (
            <line key={y} x1={18} y1={y} x2={rep ? 80 : 142} y2={50} />
          ))}
        </g>
        {rep && (
          <line
            x1={80}
            y1={50}
            x2={142}
            y2={50}
            className="stroke-primary"
            strokeWidth={4}
          />
        )}
        {ys.map((y) => (
          <circle
            key={y}
            cx={18}
            cy={y}
            r={5}
            fill="currentColor"
            fillOpacity={0.85}
          />
        ))}
        {rep && <circle cx={80} cy={50} r={7} className="fill-primary" />}
        <rect
          x={136}
          y={40}
          width={20}
          height={20}
          rx={3}
          fill="none"
          stroke="currentColor"
          strokeWidth={1.5}
        />
      </svg>
      <div className="mt-5 grid gap-6 @xl:grid-cols-2">
        {list("What it gives", pros, "+", "text-primary")}
        {list("What it costs", cons, "−", "text-warning")}
      </div>
    </div>
  );
}

/** Where the DAO starts and where its members may take it: how much a voice weighs. */
function DemocracyToMeritocracy() {
  const stage = (
    when: string,
    name: string,
    weight: string,
    lines: string[],
    now: boolean,
  ) => (
    <div
      className={`rounded-lg border px-4 py-3 ${now ? "border-primary/40 bg-primary/10" : "border-dashed border-line"}`}
    >
      <span
        className={`text-xs font-medium tracking-widest uppercase ${now ? "text-primary" : "text-subtle"}`}
      >
        {when}
      </span>
      <h4 className="mt-1 font-medium text-contrast">{name}</h4>
      <p className="mt-1 text-sm leading-snug text-contrast">{weight}</p>
      <ul className="mt-2 space-y-1 text-sm leading-snug text-muted">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </div>
  );
  return (
    <div className="grid gap-4 @xl:grid-cols-2">
      {stage(
        "Today",
        "Liquid democracy",
        "One member, one vote.",
        ["Cast it yourself or lend it", "The amount you stake changes nothing"],
        true,
      )}
      {stage(
        "If members vote for it",
        "Liquid meritocracy",
        "A voice weighs by reputation.",
        [
          "Computed from the Intuition graph",
          "Contributions, relationships and more, never bought",
          "Still yours to cast or lend",
        ],
        false,
      )}
    </div>
  );
}

/** What most DAOs' delegation does, against what Intuition Box does: the same five questions. */
function TodayVsQuest() {
  const rows = [
    [
      "Who can hold your vote",
      "One delegate, with all your weight",
      "Several delegates, each a share you set",
    ],
    ["Can they pass it on", "No: one hop", "Yes: trust forms chains"],
    [
      "On what",
      "Every proposal, until you switch",
      "Every quest, or one quest only",
    ],
    [
      "When you disagree",
      "Move your whole weight elsewhere",
      "Vote yourself: your vote has the last word",
    ],
    [
      "What the record shows",
      "The delegate and a total",
      "The delegate and each person behind the vote",
    ],
  ];
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-104 border-collapse text-left text-sm">
        <thead>
          <tr className="text-xs tracking-widest text-subtle uppercase">
            <th className="pr-3 pb-2 font-medium">
              <span className="sr-only">Question</span>
            </th>
            <th className="pr-3 pb-2 font-medium">Most DAOs today</th>
            <th className="pb-2 font-medium text-primary">Intuition Box</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map(([q, today, quest]) => (
            <tr key={q} className="align-top">
              <th scope="row" className="py-2.5 pr-3 font-normal text-muted">
                {q}
              </th>
              <td className="py-2.5 pr-3 text-muted">{today}</td>
              <td className="py-2.5 text-contrast">{quest}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The two cases: delegates beside your own vote, and delegates as your whole vote. */
function WithOrWithoutYou() {
  const bar = (
    title: string,
    note: string,
    parts: Array<{ label: string; grow: number; cls: string }>,
  ) => (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <h4 className="text-sm font-medium text-contrast">{title}</h4>
        <span className="text-xs text-subtle">{note}</span>
      </div>
      <div
        className="mt-2 flex h-9 gap-1"
        role="img"
        aria-label={`${title}: ${parts.map((p) => p.label).join(", ")}`}
      >
        {parts.map((p) => (
          <span
            key={p.label}
            style={{ flexGrow: p.grow, flexBasis: 0 }}
            className={`flex min-w-0 items-center justify-center rounded-md px-2 text-xs ${p.cls}`}
          >
            <span className="truncate">{p.label}</span>
          </span>
        ))}
      </div>
    </div>
  );
  return (
    <div className="space-y-6">
      {bar("You voted", "they add a little, never against you", [
        {
          label: "Your own stakes",
          grow: 82,
          cls: "bg-secondary text-contrast",
        },
        { label: "Delegates", grow: 18, cls: "bg-primary/25 text-primary" },
      ])}
      {bar("You didn’t vote", "together they are 100 % of your vote", [
        {
          label: "Your delegates, small amounts",
          grow: 100,
          cls: "bg-primary/25 text-primary",
        },
      ])}
    </div>
  );
}

const CHAPTERS = [
  "Intuition Box DAO",
  "Voting today",
  "Liquid voting",
  "The quest",
] as const;
type Chapter = (typeof CHAPTERS)[number];

type Screen = {
  chapter: Chapter;
  title: string;
  body: ReactNode;
  /** The visual, at one of its steps when it has several. */
  visual: (step: number) => ReactNode;
  /** The steps the visual plays through, named; one beat of the timeline each. */
  steps?: readonly string[];
  /** The visual takes the card's whole width, under the text. */
  wide?: boolean;
};

const SCREENS: readonly Screen[] = [
  {
    chapter: "Intuition Box DAO",
    title: "Intuition Box members vote on everything",
    body: (
      <>
        Intuition Box is run by its members: what it stands for, who is one of
        us, where the money goes, which work gets rewarded, and the rules
        themselves. Every decision is a claim on Intuition that members stake
        TRUST for or against, so anyone can read who decided what. We start with
        one vote, the weekly quest.
      </>
    ),
    visual: () => <DaoAreas />,
  },
  {
    chapter: "Voting today",
    title: "Direct voting: everyone votes on everything",
    body: (
      <>
        The simplest way to decide together: every member votes on every
        proposal. It works for a few decisions a year. A DAO that decides every
        week asks for more attention than anyone has.
      </>
    ),
    visual: () => (
      <ClassicWay
        rep={false}
        pros={["Every member counts the same", "Nobody speaks in your place"]}
        cons={[
          "Nobody has time to read every proposal, so turnout collapses",
          "Those with the most time end up deciding",
        ]}
      />
    ),
  },
  {
    chapter: "Voting today",
    title: "Delegated voting: one person votes for you",
    body: (
      <>
        The usual answer: hand your vote to a delegate who follows things for
        you. Decisions get made, but your voice now sits with one person, on
        every subject, until you take it back.
      </>
    ),
    visual: () => (
      <ClassicWay
        rep
        pros={[
          "Decisions get made when you are away",
          "People who follow the subject cast the votes",
        ]}
        cons={[
          "One person holds all your weight, on subjects they may not know",
          "A few delegates end up deciding everything",
          "The record shows the delegate, not the people behind the vote",
        ]}
      />
    ),
  },
  {
    chapter: "Liquid voting",
    title: "The third way: liquid voting",
    body: (
      <>
        Your voice stays yours. Cast it yourself, or lend it to people you
        trust, who can pass it on, and take it back whenever you disagree. Watch
        where twelve voices go over three weekly quests.
      </>
    ),
    visual: (step) => <VoteFlowScene step={step} />,
    steps: VOTE_FLOW_STEPS,
    wide: true,
  },
  {
    chapter: "Liquid voting",
    title: "Most DAOs stop halfway. Intuition Box goes further",
    body: (
      <>
        Here you split your voice between several delegates, in shares you set,
        and they can pass it on. Your own vote always stands above theirs. And a
        vote cast for you is your vote on the record, with the delegate who cast
        it named beside it.
      </>
    ),
    visual: () => <TodayVsQuest />,
  },
  {
    chapter: "Liquid voting",
    title: "We start as a liquid democracy. It may become a liquid meritocracy",
    body: (
      <>
        Today every member counts for one vote, cast or lent. Later, members may
        decide that a voice should weigh by its holder’s reputation, computed
        from the Intuition graph: what they contributed, who trusts them, and
        whatever else members choose to count. That change is a rule of the DAO,
        so members vote on it.
      </>
    ),
    visual: () => <DemocracyToMeritocracy />,
  },
  {
    chapter: "The quest",
    title: "The first vote: one week, one quest, $250",
    body: (
      <>
        Every week a new quest goes live. Anyone in the community can take it on
        and link their work before the week ends. Every entry is a claim that
        members stake for or against. Each member counts for one vote, whatever
        the amount, and the top three share the reward.
      </>
    ),
    visual: () => <QuestFacts />,
  },
  {
    chapter: "The quest",
    title: "Your delegates back your vote, or stand in for it",
    body: (
      <>
        Every member names delegates, who stake small amounts of TRUST for them
        on each quest. When you vote yourself, they only add small stakes beside
        yours, never on the opposite side. When you don’t vote, their stakes
        together are 100 % of your vote.
      </>
    ),
    visual: () => <WithOrWithoutYou />,
  },
  {
    chapter: "The quest",
    title: "The last word is yours, within limits you set",
    body: (
      <>
        Delegates join {days(OPENS_DAY)} in, once you have had time to vote
        first, and stop {days(CLOSES_DAYS)} before the end, so you can change
        anything they cast for you. They stake from a voting account you fund,
        up to a cap you set per quest, and you can revoke them at any time.
      </>
    ),
    visual: () => <WeekTimeline />,
  },
];

/** One stop of the timeline: a screen, or one step of a screen's visual. */
type Beat = { screen: number; step: number; label: string };
const BEATS: readonly Beat[] = SCREENS.flatMap((x, screen) =>
  (x.steps ?? [x.title]).map((label, step) => ({ screen, step, label })),
);
/** How long a beat stays while playing: a step of the scene is watched, a text screen is read. */
const WATCH_MS = 5_200;
/** At about 230 words a minute, and never too short to notice that the screen changed. */
const readMs = (text: string) => Math.max(11_000, text.length * 50);

const iconCls = "h-4 w-4";

/** Where the timeline stands: a beat, and how far into it (0 to 1). */
type Position = { beat: number; into: number };

/**
 * The timeline: one track per chapter, a mark per beat, the played part
 * filled. While playing, the cursor travels along the track, so that one sees
 * the explanation moves on by itself. The cursor can be dragged along the
 * tracks, forward or back; a beat can also be clicked, or reached from the
 * keyboard.
 */
function Timeline({
  at,
  from,
  seek,
  playing,
  lasts,
  onToggle,
  onSeek,
  onEnd,
}: {
  at: number;
  /** Where in the beat to start from, set again at each seek. */
  from: number;
  /** Changes at each seek, even to the same place. */
  seek: number;
  playing: boolean;
  /** How long the current beat lasts, in ms, asked once it is on the page. */
  lasts: () => number;
  onToggle: () => void;
  onSeek: (to: Position) => void;
  /** The current beat was played to its end. */
  onEnd: () => void;
}) {
  const [into, setInto] = useState(from);
  const [dragging, setDragging] = useState(false);
  const tracks = useRef<Array<HTMLDivElement | null>>([]);
  const ended = useEffectEvent(onEnd);

  // a seek sends the cursor where it was asked to go
  const [sent, setSent] = useState({ at, from, seek });
  if (sent.at !== at || sent.from !== from || sent.seek !== seek) {
    setSent({ at, from, seek });
    setInto(from);
  }
  const startsFrom = useEffectEvent(() => into);
  const lastsNow = useEffectEvent(lasts);

  // the cursor advances with time, frame by frame; a drag holds it
  useEffect(() => {
    if (!playing || dragging) return;
    const duration = lastsNow();
    const started = performance.now() - startsFrom() * duration;
    let frame = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - started) / duration);
      setInto(p);
      if (p >= 1) return ended();
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, dragging, at, seek]);

  const chapters = CHAPTERS.map((chapter) => {
    const beats = BEATS.map((b, i) => ({ ...b, i })).filter(
      (b) => SCREENS[b.screen].chapter === chapter,
    );
    return {
      chapter,
      beats,
      first: beats[0].i,
      end: beats[beats.length - 1].i,
    };
  });

  /** The beat under a pointer: the track it is over, or the nearest one. */
  const positionAt = (x: number): Position | null => {
    let best: { index: number; gap: number } | null = null;
    tracks.current.forEach((el, index) => {
      if (!el) return;
      const r = el.getBoundingClientRect();
      const gap = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
      if (!best || gap < best.gap) best = { index, gap };
    });
    const found = best as { index: number; gap: number } | null;
    const el = found ? tracks.current[found.index] : null;
    if (!found || !el) return null;
    const r = el.getBoundingClientRect();
    const { beats, first } = chapters[found.index];
    const along =
      Math.min(0.9999, Math.max(0, (x - r.left) / r.width)) * beats.length;
    return { beat: first + Math.floor(along), into: along - Math.floor(along) };
  };
  const scrub = (e: ReactPointerEvent) => {
    const to = positionAt(e.clientX);
    if (to) onSeek(to);
  };

  return (
    <div className="flex items-start gap-3">
      <Button
        variant="outline"
        size="icon"
        onClick={onToggle}
        aria-label={playing ? "Pause" : "Play"}
      >
        {playing ? (
          <svg
            aria-hidden
            viewBox="0 0 16 16"
            className={iconCls}
            fill="currentColor"
          >
            <rect x="3" y="2.5" width="3.5" height="11" rx="1" />
            <rect x="9.5" y="2.5" width="3.5" height="11" rx="1" />
          </svg>
        ) : (
          <svg
            aria-hidden
            viewBox="0 0 16 16"
            className={iconCls}
            fill="currentColor"
          >
            <path d="M4 2.6v10.8a.6.6 0 0 0 .9.5l9-5.4a.6.6 0 0 0 0-1l-9-5.4a.6.6 0 0 0-.9.5Z" />
          </svg>
        )}
      </Button>
      <ol className="flex min-w-0 flex-1 gap-1.5 pt-3" aria-label="Chapters">
        {chapters.map(({ chapter, beats, first, end }, index) => {
          const on = at >= first && at <= end;
          const played =
            at > end ? 1 : at < first ? 0 : (at - first + into) / beats.length;
          return (
            <li
              key={chapter}
              style={{ flexGrow: beats.length + 1, flexBasis: 0 }}
              // wide enough for its name where there is room: a one-screen chapter is a short track
              className="min-w-0 @3xl:min-w-fit"
            >
              <div
                ref={(el) => {
                  tracks.current[index] = el;
                }}
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  setDragging(true);
                  scrub(e);
                }}
                onPointerMove={(e) => dragging && scrub(e)}
                onPointerUp={() => setDragging(false)}
                onPointerCancel={() => setDragging(false)}
                className={`relative -my-3 touch-none py-3 select-none ${dragging ? "cursor-grabbing" : "cursor-pointer"}`}
              >
                <div className="relative h-2 rounded-full bg-neutral">
                  <div
                    className="absolute inset-y-0 left-0 rounded-full bg-primary"
                    style={{ width: `${played * 100}%` }}
                  />
                  <div className="absolute inset-0 flex">
                    {beats.map((b) => (
                      <button
                        key={b.i}
                        type="button"
                        // a pointer is handled by the track; this is for the keyboard
                        onClick={(e) =>
                          e.detail === 0 && onSeek({ beat: b.i, into: 0 })
                        }
                        aria-label={`${chapter}: ${b.label}`}
                        aria-current={b.i === at ? "step" : undefined}
                        className="group relative flex-1 focus-visible:outline-hidden"
                      >
                        <span
                          className={`absolute top-1/2 left-0 h-1 w-1 translate-x-1 -translate-y-1/2 rounded-full group-focus-visible:h-2 group-focus-visible:w-2 group-focus-visible:ring-2 group-focus-visible:ring-focus/50 ${
                            b.i < at || (b.i === at && into > 0.08)
                              ? "bg-muted"
                              : "bg-subtle"
                          }`}
                        />
                      </button>
                    ))}
                  </div>
                  {on && (
                    <span
                      aria-hidden
                      className={`pointer-events-none absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border border-contour bg-white shadow-sm motion-safe:transition-transform motion-safe:duration-(--duration-sm) motion-safe:ease-(--ease) ${dragging ? "scale-125 cursor-grabbing" : ""}`}
                      style={{ left: `${played * 100}%` }}
                    />
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => onSeek({ beat: first, into: 0 })}
                className={`mt-2.5 block max-w-full truncate text-left text-sm motion-color focus-visible:ring-2 focus-visible:ring-focus/50 focus-visible:outline-hidden ${on ? "font-medium text-contrast" : "text-muted hover:text-contrast"}`}
              >
                {chapter}
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/**
 * The explanation before the first choice, in chapters: what a quest is, the
 * two classic ways to decide, liquid voting (the governance explainer's scene,
 * explainer.dao.intuition.box, adapted) and how Quest runs it. A timeline
 * shows every beat and plays through them from the start, unless motion is
 * not wanted: Next and Back are shortcuts, not the way forward.
 */
export function HowItWorks({ onDone }: { onDone: () => void }) {
  const [{ beat: at, into, seek }, setPlace] = useState({
    beat: 0,
    into: 0,
    seek: 0,
  });
  // it plays by itself from the first screen, unless motion is not wanted, until the visitor plays or pauses
  const reduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const hydrated = useHydrated();
  const [played, setPlaying] = useState<boolean | null>(null);
  const playing = played ?? (hydrated && !reduced);
  const beat = BEATS[at];
  const screen = SCREENS[beat.screen];
  /** What the current screen says, its visual included. */
  const text = useRef<HTMLDivElement>(null);
  const last = at === BEATS.length - 1;

  /** The first beat of the screen before or after this one. */
  const screenStart = (index: number) =>
    BEATS.findIndex((b) => b.screen === index);
  /** Moves the timeline; playing or paused stays as it is. */
  const go = (to: number, startInto = 0) =>
    setPlace((p) => ({ beat: to, into: startInto, seek: p.seek + 1 }));
  // a beat played to its end gives way to the next; the last one stops
  const onEnd = () => {
    if (last) {
      go(at, 1);
      setPlaying(false);
    } else {
      go(at + 1);
    }
  };

  const onToggle = () => {
    // Restart only after the final beat has finished.
    if (!playing && last && into === 1) go(0);
    setPlaying(!playing);
  };
  const next = () => go(screenStart(beat.screen + 1));
  const lastScreen = beat.screen === SCREENS.length - 1;

  return (
    <section
      aria-labelledby="how-title"
      className="rounded-lg border border-edge bg-surface p-5 sm:p-8"
    >
      <div className="mb-7">
        <Timeline
          at={at}
          from={into}
          seek={seek}
          playing={playing}
          lasts={() =>
            screen.steps ? WATCH_MS : readMs(text.current?.textContent ?? "")
          }
          onToggle={onToggle}
          onSeek={(to) => go(to.beat, to.into)}
          onEnd={onEnd}
        />
      </div>

      <div
        ref={text}
        // one height for every screen, the tallest visual's (the DAO's areas),
        // so the card does not jump from one screen to the next
        className={`grid items-center gap-8 @4xl:min-h-120 ${
          screen.wide
            ? "@4xl:grid-cols-[minmax(0,1fr)_minmax(0,1.9fr)]"
            : "@4xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]"
        }`}
      >
        <div>
          <h2
            id="how-title"
            className="text-2xl leading-tight font-semibold tracking-tight text-contrast sm:text-3xl"
          >
            {screen.title}
          </h2>
          <p className="mt-3 max-w-prose text-base leading-relaxed text-muted">
            {screen.body}
          </p>
        </div>
        <div className="rounded-lg border border-edge bg-foundation p-5">
          {screen.visual(beat.step)}
        </div>
      </div>

      <div className="mt-8 flex flex-wrap items-center gap-3">
        {beat.screen > 0 && (
          <Button
            variant="outline"
            onClick={() => go(screenStart(beat.screen - 1))}
          >
            Back
          </Button>
        )}
        <Button onClick={() => (lastScreen ? onDone() : next())}>
          {lastScreen ? "Choose your delegates" : "Next"}
        </Button>
        {!lastScreen && (
          <button
            type="button"
            onClick={onDone}
            className="ml-auto text-sm text-muted underline-offset-4 hover:text-contrast hover:underline focus-visible:ring-2 focus-visible:ring-focus/50 focus-visible:outline-hidden"
          >
            Skip to choosing delegates
          </button>
        )}
      </div>
    </section>
  );
}
