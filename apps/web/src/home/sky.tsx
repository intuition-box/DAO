import {
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { Link } from "react-router";

import { AccountAvatar } from "@intuition-box/ui/account-avatar";
import { Logomark } from "@intuition-box/ui/brand";
import { Triple } from "@intuition-box/ui/triple";
import { ToggleGroup, ToggleGroupItem } from "@waveso/ui/toggle-group";

import { cn } from "@/lib/misc";

import { AppPicture } from "./app-picture";
import { MIDDLE, RADIUS, spotsOf, starOf, type Spot } from "./orbit";
import {
  HEIGHT_LABEL,
  HEIGHTS,
  type Body,
  type Height,
  type Look,
  type Scene,
} from "./sky-scenes";

/** How much smaller everything is one height up: the whole sky becomes one of the faces of the next. */
const STEP = 12;

/**
 * Where a scene stands while one looks from `height`. Below, it has sunk into
 * its place in the scene above it. Above, it is still so close that only that
 * place is in sight. Both move along the same line, so one seems to go up from
 * one to the other.
 */
function transformOf(scene: number, at: number, from: Spot): string {
  const [x, y] = [from.x - MIDDLE.x, from.y - MIDDLE.y];
  if (scene < at) return `translate(${x}%, ${y}%) scale(${1 / STEP})`;
  if (scene > at)
    return `translate(${-x * STEP}%, ${-y * STEP}%) scale(${STEP})`;
  return "translate(0%, 0%) scale(1)";
}

export interface SkyProps {
  /** From the closest to the highest. */
  scenes: readonly Scene[];
  height: Height;
  onHeight: (height: Height) => void;
}

/**
 * The visitor and what is around them, from three heights: the people who
 * vouch for them, the DAO they are one member of, and the network it is one
 * app of. Going up, whoever was in the middle takes a place among others.
 * Everything in it is a link, and pointing at one says the claim that ties it.
 */
export function Sky({ scenes, height, onHeight }: SkyProps) {
  const [pointedId, setPointedId] = useState<string | null>(null);
  const at = scenes.findIndex((scene) => scene.height === height);
  const scene = scenes[at];
  // read anew: it may be named meanwhile, or gone
  const pointed = scene.bodies.find(({ id }) => id === pointedId);
  const spots = scenes.map(({ bodies }) => spotsOf(bodies));

  return (
    <section
      aria-label="Where you stand"
      className="flex flex-col overflow-clip rounded-lg border border-edge bg-surface"
    >
      <div className="flex justify-center px-4 pt-4">
        <ToggleGroup
          aria-label="How high to look from"
          size="sm"
          value={[height]}
          onValueChange={([next]) => {
            setPointedId(null);
            // pressing the one that is on would leave none
            if (next) onHeight(next as Height);
          }}
        >
          {HEIGHTS.map((value) => (
            <ToggleGroupItem key={value} value={value}>
              {HEIGHT_LABEL[value]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      {/* two lines, so that nothing moves as it changes */}
      <p className="flex min-h-16 items-center justify-center px-4 pt-3 text-center text-sm text-balance text-muted">
        {pointed ? <Reason body={pointed} /> : scene.caption}
      </p>
      <div className="relative aspect-square w-full overflow-clip">
        {scenes.map((each, i) => {
          // the place one goes through is in the higher scene of the two
          const place =
            i < at
              ? spots[i + 1]?.get(scenes[i + 1]?.from ?? "")
              : spots[i].get(each.from ?? "");
          const isHere = i === at;
          return (
            <div
              key={each.height}
              inert={!isHere}
              className={cn(
                "absolute inset-0 ease-(--ease) motion-safe:transition-[transform,opacity]",
                "motion-safe:[transition-duration:calc(var(--duration-lg)*4),calc(var(--duration-lg)*2)]",
                isHere ? "opacity-100" : "opacity-0",
              )}
              // computed at runtime, so an inline style (CLAUDE.md)
              style={{ transform: transformOf(i, at, place ?? MIDDLE) }}
            >
              <Scenery
                scene={each}
                spots={spots[i]}
                pointed={isHere ? pointed : undefined}
                onPoint={setPointedId}
              />
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** Why something is there: the claim that says so, or a few words. */
function Reason({ body: { name, claim, note } }: { body: Body }) {
  if (!claim) return note ?? name;
  const [subject, predicate, object] = claim;
  return (
    <Triple
      subject={subject}
      predicate={predicate}
      object={object}
      isCentered
    />
  );
}

/** The same for who doesn't see it, after its name. */
const reasonOf = ({ claim, note }: Body) =>
  claim ? claim.slice(1).join(" ") : note;

interface SceneryProps {
  scene: Scene;
  spots: ReadonlyMap<string, Spot>;
  pointed: Body | undefined;
  onPoint: (id: string | null) => void;
}

const positionOf = ({ x, y }: Spot) => ({ left: `${x}%`, top: `${y}%` });

/** One height: its rings, its stars, and everything around the middle. */
function Scenery({ scene, spots, pointed, onPoint }: SceneryProps) {
  const spot = pointed && spots.get(pointed.id);
  return (
    <>
      <svg
        aria-hidden
        viewBox="0 0 100 100"
        className="absolute inset-0 size-full"
        fill="none"
      >
        {Object.values(RADIUS).map((r) => (
          <circle
            key={r}
            cx={50}
            cy={50}
            r={r}
            className="stroke-edge"
            vectorEffect="non-scaling-stroke"
          />
        ))}
        {/* nothing is tied to the middle at rest: every line at once would be a web */}
        {spot && (
          <line
            x1={50}
            y1={50}
            x2={spot.x}
            y2={spot.y}
            className="stroke-primary"
            strokeWidth={1.5}
            strokeLinecap="round"
            strokeDasharray="0.1 4"
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>
      {scene.stars?.map((address) => (
        <span
          key={address}
          aria-hidden
          className="absolute size-1 -translate-1/2 rounded-full bg-success"
          style={positionOf(starOf(address))}
        />
      ))}
      <span className="absolute top-1/2 left-1/2 -translate-1/2 @max-md:scale-75">
        <Face look={scene.middle.look} isMiddle />
      </span>
      <ul aria-label={`Around ${scene.middle.name}`}>
        {scene.bodies.map((body, i) => {
          const at = spots.get(body.id);
          if (!at) return null;
          return (
            <li
              key={body.id}
              className={cn(
                "absolute -translate-1/2 motion-color focus-within:z-1 hover:z-1",
                // on a phone the names of the ones inside need the room
                body.ring === 2 && "@max-md:scale-75",
                pointed && pointed.id !== body.id && "opacity-60",
              )}
              style={positionOf(at)}
            >
              <BodyLink
                body={body}
                onPoint={onPoint}
                isPointed={pointed?.id === body.id}
                isStop={pointed ? pointed.id === body.id : i === 0}
              >
                <Face look={body.look} isSmall={body.ring === 2} />
                <span
                  className={cn(
                    "absolute top-full left-1/2 mt-1 -translate-x-1/2 truncate text-xs whitespace-nowrap",
                    body.ring === 1
                      ? "max-w-22 text-contrast @max-md:max-w-17"
                      : "max-w-20 text-muted @max-md:sr-only",
                  )}
                >
                  <Name>{body.name}</Name>
                </span>
              </BodyLink>
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** Its name under it. A phone has room for the start of a short address, "0x56d5…70e2", alone. */
function Name({ children: name }: { children: string }) {
  const [start, end] = name.split("…");
  return (
    <>
      {start}
      {end && <span className="@max-md:hidden">…{end}</span>}
    </>
  );
}

/** Which way each arrow goes around: on to the next one, or back. */
const STEPS: Partial<Record<string, 1 | -1>> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
};

/** The sky is one stop for the Tab key, and the arrows go around it. */
function handleArrows(event: KeyboardEvent<HTMLElement>) {
  const step = STEPS[event.key];
  if (!step) return;
  const links = [
    ...(event.currentTarget.closest("ul")?.querySelectorAll<HTMLElement>("a") ??
      []),
  ];
  const at = links.indexOf(event.currentTarget);
  event.preventDefault();
  links[(at + step + links.length) % links.length]?.focus();
}

interface BodyLinkProps extends Pick<SceneryProps, "onPoint"> {
  body: Body;
  /** Whether it is the one the sky says the reason of. */
  isPointed: boolean;
  /** Where the Tab key lands. */
  isStop: boolean;
  children: ReactNode;
}

/**
 * The way to its page, or to its own site. Pointing at it or reaching it by
 * key says why it is there. A finger can't point, so its first tap says it and
 * the next one opens it.
 */
function BodyLink({
  body,
  onPoint,
  isPointed,
  isStop,
  children,
}: BodyLinkProps) {
  const reasonId = useId();
  const reason = reasonOf(body);
  // told as the finger lands: by the time it is a click, the focus has pointed at it
  const isFirstTap = useRef(false);
  const link = {
    tabIndex: isStop ? 0 : -1,
    "aria-describedby": reason ? reasonId : undefined,
    onKeyDown: handleArrows,
    className:
      "relative block rounded-full focus-visible:ring-3 focus-visible:ring-focus/50 focus-visible:outline-hidden",
    onPointerEnter: ({ pointerType }: PointerEvent) => {
      if (pointerType !== "touch") onPoint(body.id);
    },
    onPointerLeave: ({ pointerType }: PointerEvent) => {
      if (pointerType !== "touch") onPoint(null);
    },
    onPointerDown: ({ pointerType }: PointerEvent) => {
      isFirstTap.current = pointerType === "touch" && !isPointed;
    },
    onClick: (event: MouseEvent) => {
      // a key's click counts no taps, whatever a finger did before it
      if (!isFirstTap.current || event.detail === 0) return;
      event.preventDefault();
      onPoint(body.id);
    },
    onFocus: () => onPoint(body.id),
    onBlur: () => onPoint(null),
  };
  return (
    <>
      {"to" in body ? (
        <Link to={body.to} {...link}>
          {children}
        </Link>
      ) : (
        <a href={body.href} target="_blank" rel="noreferrer" {...link}>
          {children}
        </a>
      )}
      {reason && (
        <span id={reasonId} hidden>
          {reason}
        </span>
      )}
    </>
  );
}

interface FaceProps {
  look: Look;
  isMiddle?: boolean;
  isSmall?: boolean;
}

/** What something looks like: someone's face, an item's icon, an app's picture. */
function Face({ look, isMiddle = false, isSmall = false }: FaceProps) {
  const size = isMiddle ? "size-16" : isSmall ? "size-8" : "size-10";
  switch (look.kind) {
    case "person":
      return (
        <AccountAvatar
          address={look.address}
          image={look.image}
          size={isMiddle ? "xl" : isSmall ? "default" : "lg"}
          member={look.isMember}
        />
      );
    case "item":
      return (
        <span
          className={cn(
            "grid place-items-center rounded-md border",
            size,
            look.isLive
              ? "border-primary bg-primary text-white"
              : "border-edge bg-elevated text-muted",
          )}
        >
          <look.icon aria-hidden className="size-4" />
        </span>
      );
    case "app":
      return <AppPicture {...look} className={size} />;
    case "dao":
      return (
        <span
          className={cn(
            "grid place-items-center rounded-full border border-edge bg-elevated text-contrast",
            size,
          )}
        >
          <Logomark size={isMiddle ? 32 : 20} />
        </span>
      );
    case "network":
      return (
        <span
          className={cn(
            "grid place-items-center rounded-full border border-edge bg-elevated text-contrast",
            size,
          )}
        >
          <span className="size-6 rounded-full border-4 border-current" />
        </span>
      );
  }
}
