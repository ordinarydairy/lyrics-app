import { useId, useState } from "react";
import { Button } from "../components/ui/button";
import { Dialog } from "../components/ui/dialog";
import type { SongDoc } from "./doc";
import { cleanTags } from "./order";
import { asIs, Sentence } from "./ui";

/** The open song's tags, with a field that suggests tags already in use. */
export function TagEditor({ tags, known, onChange }: { tags: string[]; known: string[]; onChange: (tags: string[]) => void }) {
  const [draft, setDraft] = useState("");
  const list = useId();
  function add() {
    const next = cleanTags([...tags, ...draft.split(",")]);
    if (next.length > tags.length) onChange(next);
    setDraft("");
  }
  return (
    <div className="tag-editor">
      {tags.map((tag) => (
        <span key={tag} className="tag">
          {tag}
          <button type="button" aria-label={`remove tag ${tag}`} title="remove tag" onClick={() => onChange(tags.filter((item) => item !== tag))}>
            <svg viewBox="0 0 10 10" width="8" height="8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
              <path d="M2 2l6 6M8 2L2 8" />
            </svg>
          </button>
        </span>
      ))}
      <input
        className="tag-input"
        aria-label="add a tag"
        placeholder="add tag"
        list={list}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={add}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter" || event.key === ",") {
            event.preventDefault();
            add();
          }
          if (event.key === "Escape") setDraft("");
        }}
      />
      <datalist id={list}>
        {known.filter((tag) => !tags.includes(tag)).map((tag) => <option key={tag} value={tag} />)}
      </datalist>
    </div>
  );
}

/** Tags for one or many songs at once. A half-filled box means only some of them have the tag. */
export function TagDialog({
  songs,
  known,
  onApply,
  onClose,
}: {
  songs: SongDoc[];
  known: string[];
  onApply: (add: string[], remove: string[]) => void;
  onClose: () => void;
}) {
  const [choice, setChoice] = useState<Record<string, boolean>>({});
  const [draft, setDraft] = useState("");
  const [made, setMade] = useState<string[]>([]);
  const all = [...new Set([...known, ...made])];
  const create = () => {
    const next = cleanTags(draft.split(","));
    setMade((prev) => [...prev, ...next]);
    setChoice((prev) => ({ ...prev, ...Object.fromEntries(next.map((tag) => [tag, true])) }));
    setDraft("");
    return next;
  };
  return (
    <Dialog
      open
      onOpenChange={(on) => !on && onClose()}
      title={<Sentence text={songs.length === 1 ? `Tag ${songs[0].title ? asIs(songs[0].title) : "song"}` : `Tag ${songs.length} songs`} />}
      size="sm"
      footer={
        <Button
          onClick={() => {
            const fresh = create();
            const picked = Object.keys(choice);
            onApply([...picked.filter((tag) => choice[tag]), ...fresh], picked.filter((tag) => !choice[tag] && !fresh.includes(tag)));
          }}
        >
          Save tags
        </Button>
      }
    >
      <form
        className="search"
        onSubmit={(event) => {
          event.preventDefault();
          create();
        }}
      >
        <input className="field" aria-label="new tag" placeholder="new tag" value={draft} onChange={(event) => setDraft(event.target.value)} />
        <Button type="submit" variant="secondary" disabled={!draft.trim()}>
          Add
        </Button>
      </form>
      <div className="sources">
        {all.map((tag) => {
          const have = songs.filter((song) => song.tags.includes(tag)).length;
          const on = choice[tag] ?? have === songs.length;
          return (
            <label key={tag} className="source">
              <input
                type="checkbox"
                checked={on}
                ref={(box) => {
                  if (box) box.indeterminate = choice[tag] === undefined && have > 0 && have < songs.length;
                }}
                onChange={(event) => setChoice((prev) => ({ ...prev, [tag]: event.target.checked }))}
              />
              <span>{tag}</span>
            </label>
          );
        })}
      </div>
    </Dialog>
  );
}
