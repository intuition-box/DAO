import {
  BEST_OF,
  QUEST_COLLECTION,
} from "@intuition-box/core/quests/constants";
import { Input } from "@waveso/ui/input";
import { Textarea } from "@waveso/ui/textarea";

import type { Published } from "@/components/composer-context";
import {
  updateDraft,
  useComposerDraft,
  type DraftField,
} from "@/components/composer-draft";
import { ComposerForm } from "@/components/composer-form";
import { Field } from "@/components/forms";
import { isHttpUrl } from "@/lib/is-http-url";
import { useQuestWrites } from "@/quests/ontology";

/** The draft's fields a quest proposal fills. */
const FIELDS: DraftField[] = ["title", "description", "brief", "cover"];

const LINK_ERROR = "Enter a full link, starting with https://";

/**
 * Anyone proposes a quest: a URL atom pointing to the brief, claimed as
 * (quest, "best of", "Intuition.box Quest"). Members then back proposals,
 * and admins schedule the next one. Shown in the composer.
 */
export function ProposeQuestForm() {
  const { proposeQuest, lastHash } = useQuestWrites();
  const draft = useComposerDraft();
  const name = draft.title ?? "";
  const description = draft.description ?? "";
  const url = draft.brief ?? "";
  const image = draft.cover ?? "";

  const urlError = url && !isHttpUrl(url) ? LINK_ERROR : "";
  const imageError = image && !isHttpUrl(image) ? LINK_ERROR : "";
  const valid =
    name.trim().length > 2 &&
    description.trim().length > 10 &&
    isHttpUrl(url) &&
    !imageError;

  const publish = async (): Promise<Published> => {
    const title = name.trim();
    const id = await proposeQuest({
      name: title,
      description: description.trim(),
      url: url.trim(),
      image: image.trim() || undefined,
    });
    return {
      title: "Quest proposed",
      description: title,
      href: `/quests/${id}`,
      action: "Open the quest",
      hashes: [lastHash()],
    };
  };

  return (
    <ComposerForm
      valid={valid}
      fields={FIELDS}
      publish={publish}
      submitLabel="Publish the proposal"
      claim={{
        subject: name.trim() || "quest",
        subjectIsKind: !name.trim(),
        predicate: BEST_OF,
        object: QUEST_COLLECTION,
      }}
      plan="Published in up to two wallet transactions, one for the quest and one for the claim."
    >
      <p className="text-sm leading-relaxed text-muted">
        One quest runs every week, with $250 for three winners. Open a pull
        request in the{" "}
        <a
          href="https://github.com/intuition-box/quests"
          target="_blank"
          rel="noreferrer"
          className="rounded-sm text-primary underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-focus/50 focus-visible:outline-hidden"
        >
          quests repository
        </a>{" "}
        that adds one file under <code>quests/</code>. Once it is merged, add
        the link to that file here. The most supported proposals are scheduled
        next.
      </p>

      <Field
        id="q-name"
        label="Quest title"
        hint="Short and specific, such as “Give actionable feedback”."
      >
        <Input
          id="q-name"
          value={name}
          onChange={(e) => updateDraft({ title: e.target.value })}
          maxLength={80}
          required
        />
      </Field>

      <Field
        id="q-desc"
        label="What to do"
        hint="One or two sentences on the task, the deliverable and why it helps the DAO."
      >
        <Textarea
          rows={4}
          id="q-desc"
          value={description}
          onChange={(e) => updateDraft({ description: e.target.value })}
          maxLength={600}
          required
        />
      </Field>

      <Field
        id="q-url"
        label="Brief"
        hint={
          urlError ||
          "Link to the file on main: the rules, the deliverable and how entries are judged."
        }
      >
        <Input
          id="q-url"
          type="url"
          inputMode="url"
          placeholder="https://"
          value={url}
          onChange={(e) => updateDraft({ brief: e.target.value })}
          aria-invalid={!!urlError}
          required
        />
      </Field>

      <Field
        id="q-image"
        label="Cover image (optional)"
        hint={imageError || "A public image link."}
      >
        <Input
          id="q-image"
          type="url"
          inputMode="url"
          placeholder="https://"
          value={image}
          onChange={(e) => updateDraft({ cover: e.target.value })}
          aria-invalid={!!imageError}
        />
      </Field>
    </ComposerForm>
  );
}
