import type { Said } from "./readJob";

/** The words in the box again, under it, with those that were understood underlined. */
export function Echo({ text, said }: { text: string; said: readonly Said[] }): React.ReactElement {
  const parts: React.ReactNode[] = [];
  let from = 0;
  for (const [start, end] of said) {
    if (start < from) continue;
    parts.push(text.slice(from, start), <mark key={start}>{text.slice(start, end)}</mark>);
    from = end;
  }
  return (
    <div className="rf-job-echo" aria-hidden="true">
      {parts}
      {text.slice(from)}
      {"\n"}
    </div>
  );
}
