import { useState } from "react";

import { BEST_OF } from "@intuition-box/core/quests/constants";
import { Input } from "@waveso/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@waveso/ui/select";
import { Textarea } from "@waveso/ui/textarea";
import type { Hex } from "viem";

import type { Published } from "@/components/composer-context";
import {
  updateDraft,
  useComposerDraft,
  type DraftField,
} from "@/components/composer-draft";
import { ComposerForm } from "@/components/composer-form";
import { Field } from "@/components/forms";
import { OnOtherNetwork } from "@/components/network-switch";
import { isHttpUrl } from "@/lib/is-http-url";

import { useQuestWrites } from "./ontology";
import { useQuests } from "./use-quests";
import { useQuestElsewhere } from "./use-quests-elsewhere";

/** The draft's fields an entry fills. The quest stays, for the next entry. */
const FIELDS: DraftField[] = ["title", "description", "link"];

/** The longest short note an entry takes. */
const NOTE_MAX = 400;

export interface SubmitEntryProps {
  /** The quest the composer was opened from; without one, the person picks a live quest. */
  questId?: string;
}

/**
 * Submit an entry to a live quest: a URL atom for the deliverable, claimed as
 * (entry, "best of", quest). Shown in the composer.
 */
export function SubmitEntry({ questId }: SubmitEntryProps) {
  const { submitEntry, lastHash } = useQuestWrites();
  const { quests, isLoading, error } = useQuests();
  const live = quests.filter((q) => q.stage === "live");
  const draft = useComposerDraft();
  const name = draft.title ?? "";
  const url = draft.link ?? "";
  const description = draft.description ?? "";

  // the quest it was opened from, else the one picked last
  const [picked, setPicked] = useState(questId ?? draft.quest);
  // the quest picked, if it is live, or the only live one
  const quest =
    live.find((q) => q.id === picked) ?? (live.length === 1 ? live[0] : null);

  const urlError =
    url && !isHttpUrl(url) ? "Enter a full link, starting with https://" : "";
  // the draft shares the description with a quest proposal, which allows more
  const noteError =
    description.length > NOTE_MAX
      ? `At most ${NOTE_MAX} characters. This one has ${description.length}.`
      : "";
  const valid =
    !!quest && name.trim().length > 2 && isHttpUrl(url) && !noteError;

  const publish = async (): Promise<Published> => {
    // the button only publishes valid fields; this says so to the types
    if (!quest) throw new Error("Choose a live quest.");
    const title = name.trim();
    // a quest's id is its atom's bytes32 term ID, a hex string
    await submitEntry(quest.id as Hex, {
      name: title,
      url: url.trim(),
      description: description.trim() || undefined,
    });
    return {
      title: "Entry submitted",
      description: title,
      href: `/quests/${quest.id}#entries`,
      action: "Open the quest",
      hashes: [lastHash()],
    };
  };

  if (error)
    return (
      <p className="text-sm text-danger">
        Quests couldn’t be loaded yet. The page keeps trying.
      </p>
    );
  if (!isLoading && live.length === 0) return <NoLiveQuest />;

  return (
    <ComposerForm
      valid={valid}
      fields={FIELDS}
      publish={publish}
      submitLabel="Submit the entry"
      claim={{
        subject: name.trim() || "entry",
        subjectIsKind: !name.trim(),
        predicate: BEST_OF,
        object: quest?.title ?? "quest",
      }}
      plan="Published in up to two wallet transactions, one for the entry and one for the claim."
    >
      <p className="text-sm leading-relaxed text-muted">
        Link your work. Your entry becomes a claim on the Intuition graph that
        members vote on.
      </p>
      <Field id="e-quest" label="Quest">
        <Select
          items={live.map((q) => ({ value: q.id, label: q.title }))}
          value={quest?.id ?? null}
          onValueChange={(next) => {
            if (!next) return;
            setPicked(next);
            updateDraft({ quest: next });
          }}
        >
          <SelectTrigger id="e-quest" className="w-full">
            <SelectValue
              placeholder={isLoading ? "Loading…" : "Choose a live quest"}
            />
          </SelectTrigger>
          <SelectContent>
            {live.map((q) => (
              <SelectItem key={q.id} value={q.id}>
                {q.title}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field id="e-name" label="Entry title">
        <Input
          id="e-name"
          value={name}
          onChange={(e) => updateDraft({ title: e.target.value })}
          maxLength={80}
          required
        />
      </Field>
      <Field
        id="e-url"
        label="Link"
        hint={urlError || "Your PR, video, article or doc."}
      >
        <Input
          id="e-url"
          type="url"
          inputMode="url"
          placeholder="https://"
          value={url}
          onChange={(e) => updateDraft({ link: e.target.value })}
          aria-invalid={!!urlError}
          required
        />
      </Field>
      <Field
        id="e-desc"
        label="Short note (optional)"
        hint={noteError || "Context for the members who vote on it."}
      >
        <Textarea
          rows={3}
          id="e-desc"
          value={description}
          onChange={(e) => updateDraft({ description: e.target.value })}
          maxLength={NOTE_MAX}
          aria-invalid={!!noteError}
        />
      </Field>
    </ComposerForm>
  );
}

/** No quest to enter here: the other network may have one. */
function NoLiveQuest() {
  const elsewhere = useQuestElsewhere();
  return (
    <div className="text-sm text-muted">
      {elsewhere ? (
        <OnOtherNetwork {...elsewhere} />
      ) : (
        <p>
          No quest is live right now. Entries open when the next quest starts.
        </p>
      )}
    </div>
  );
}
