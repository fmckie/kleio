// A file an agent linked in chat, as one row under its message: its first page in small,
// its name, kind and size, and a press opens it: in Kleio's file viewer when it draws the
// kind (Markdown, text, CSV, PDFs, pictures), else in its usual app (viewerContext.ts).
// A picture is shown above its row. A row only fetches its file once it scrolls into view,
// so a long history of reports doesn't download them all at once. While it comes, the row
// says how much has, and about how long is left.
//
// A web page (.html/.htm) opens as a site: the Mac mini gives a short-lived link on its
// sandboxed preview origin, and it opens in the browser. The page is never downloaded or
// rendered here, and there's no Save (a site is a folder, not one file).

import { useEffect, useRef, useState } from "react";
import {
  ArrowRightIcon,
  ArrowSquareOutIcon,
  CloudArrowDownIcon,
  DownloadSimpleIcon,
  FileCsvIcon,
  FileDocIcon,
  FileIcon,
  FileImageIcon,
  FilePdfIcon,
  FilePptIcon,
  FileTextIcon,
  FileXlsIcon,
  GlobeIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import { fileExtension, isSitePath } from "./filePaths";
import { useOpenFile } from "./viewerContext";
import {
  downloadText,
  fetchFile,
  fileErrorText,
  fileKind,
  formatBytes,
  openSite,
  ownerKey,
  saveFile,
  siteErrorText,
  type DownloadProgress,
  type FileInfo,
  type FileOwner,
} from "./kleioFiles";
import "./refined/file-row.css";

/** True once the element has come near the visible area (and stays true). */
function useSeen(ref: React.RefObject<HTMLElement | null>): boolean {
  const [seen, setSeen] = useState(() => typeof IntersectionObserver === "undefined");
  useEffect(() => {
    const el = ref.current;
    if (seen || !el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setSeen(true);
      },
      { rootMargin: "200px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [ref, seen]);
  return seen;
}

export function KindIcon({ name, size }: { name: string; size: number }): React.ReactElement {
  const props = { size, weight: "duotone" as const, "aria-hidden": true };
  switch (fileExtension(name)) {
    case "pdf":
      return <FilePdfIcon {...props} />;
    case "doc":
    case "docx":
      return <FileDocIcon {...props} />;
    case "xls":
    case "xlsx":
      return <FileXlsIcon {...props} />;
    case "csv":
      return <FileCsvIcon {...props} />;
    case "ppt":
    case "pptx":
      return <FilePptIcon {...props} />;
    case "png":
    case "jpg":
    case "jpeg":
    case "gif":
    case "webp":
    case "heic":
      return <FileImageIcon {...props} />;
    case "md":
    case "txt":
    case "json":
      return <FileTextIcon {...props} />;
    default:
      return <FileIcon {...props} />;
  }
}

/** The owner, kept by value (`ownerKey`): a parent's fresh but equal owner
 *  object returns the same one, so it doesn't refetch the file. */
function useStableOwner(owner: FileOwner): FileOwner {
  const [held, setHeld] = useState(owner);
  if (ownerKey(held) !== ownerKey(owner)) {
    setHeld(owner);
    return owner;
  }
  return held;
}

const PICTURES: ReadonlySet<string> = new Set(["png", "jpg", "jpeg", "gif", "webp", "heic"]);

type Load =
  { state: "loading" } | { state: "ready"; info: FileInfo } | { state: "error"; text: string };

interface CardProps {
  owner: FileOwner;
  path: string;
  /** The link's text, e.g. "Download your AI research report — 1 October 2026". */
  label: string;
  /**
   * Named in the reply rather than linked ("`report.pdf`"): shown only once the
   * file is found, never as a missing card (the agent may have meant another folder).
   */
  named?: boolean;
}

export function FileCard(props: CardProps): React.ReactElement {
  return isSitePath(props.path) ? <SiteCard {...props} /> : <DocumentCard {...props} />;
}

/** A web page: opened through the Mac mini's preview origin, never fetched. */
function SiteCard({ owner, path, label }: CardProps): React.ReactElement {
  const name = path.split("/").pop() ?? path;
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const title = label && label !== name ? label : name;

  async function open(): Promise<void> {
    if (busy) return;
    setBusy(true);
    setNote(null);
    try {
      await openSite(owner, path);
    } catch (e) {
      setNote(siteErrorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="kleio-file rf-file is-site">
      <FileRow
        label={`Open site ${name}`}
        art={<GlobeIcon size={18} aria-hidden="true" />}
        title={title}
        name={name}
        meta={busy ? "Opening…" : "Website · opens in your browser"}
        disabled={busy}
        out
        onOpen={() => void open()}
      />
      {note && (
        <p className="rf-file-note" role="status">
          {note}
        </p>
      )}
    </div>
  );
}

/** Any other file: fetched once in view for its size and first-page preview. */
function DocumentCard({ owner, path, label, named }: CardProps): React.ReactElement | null {
  const name = path.split("/").pop() ?? path;
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [progress, setProgress] = useState<DownloadProgress | null>(null);
  const [busy, setBusy] = useState<"open" | "save" | null>(null);
  const [note, setNote] = useState<string | null>(null);
  // Taps on Download. Until one, the card asks on its own, so through a
  // relay a big file waits (`held`).
  const [pulls, setPulls] = useState(0);
  const cardRef = useRef<HTMLDivElement>(null);
  const seen = useSeen(cardRef);
  const stableOwner = useStableOwner(owner);
  const openAt = useOpenFile();

  useEffect(() => {
    if (!seen) return;
    let live = true;
    setLoad({ state: "loading" });
    setProgress(null);
    fetchFile(stableOwner, path, (p) => live && setProgress(p), pulls === 0)
      .then((info) => live && setLoad({ state: "ready", info }))
      .catch((e: unknown) => live && setLoad({ state: "error", text: fileErrorText(e) }));
    return () => {
      live = false;
    };
  }, [seen, stableOwner, path, pulls]);

  async function act(kind: "open" | "save"): Promise<void> {
    if (busy) return;
    setBusy(kind);
    setNote(null);
    try {
      if (kind === "open") await openAt(owner, path, label);
      else if (await saveFile(owner, path)) setNote("Saved.");
    } catch (e) {
      setNote(fileErrorText(e));
    } finally {
      setBusy(null);
    }
  }

  // A file the reply only named, and that isn't there, is no card at all.
  if (named && load.state === "error") return null;
  const info = load.state === "ready" ? load.info : null;
  const held = info?.held === true ? info : null;
  const thumb = info?.thumbnail ?? null;
  const missing = load.state === "error";
  const title = label && label !== name ? label : name;
  const meta = [fileKind(name), info ? formatBytes(info.size) : null].filter(Boolean).join(" · ");

  const picture = thumb !== null && PICTURES.has(fileExtension(name));
  const words =
    load.state === "error"
      ? load.text
      : load.state === "loading"
        ? `Fetching from your host…${progress ? ` ${downloadText(progress)}` : ""}`
        : busy === "open"
          ? "Opening…"
          : meta;

  return (
    <div ref={cardRef} className={`kleio-file rf-file${missing ? " is-missing" : ""}`}>
      {picture && (
        <button
          type="button"
          className="rf-file-picture"
          aria-hidden="true"
          tabIndex={-1}
          disabled={busy !== null}
          onClick={() => void act("open")}
        >
          <img src={thumb} alt="" className="kleio-file-thumb" draggable={false} />
        </button>
      )}
      <FileRow
        label={`Open ${name}`}
        art={
          missing ? (
            <WarningCircleIcon size={18} aria-hidden="true" />
          ) : thumb && !picture ? (
            <img src={thumb} alt="" className="kleio-file-thumb" draggable={false} />
          ) : (
            <KindIcon name={name} size={18} />
          )
        }
        title={title}
        name={name}
        meta={words}
        waiting={load.state === "loading"}
        disabled={missing || busy !== null}
        onOpen={() => void act("open")}
      >
        {held && (
          <button
            type="button"
            className="rf-quiet"
            aria-label={`Download ${name}, ${formatBytes(held.size)}`}
            disabled={busy !== null}
            onClick={() => setPulls((n) => n + 1)}
          >
            <CloudArrowDownIcon size={15} aria-hidden="true" />
            Download
          </button>
        )}
        {!missing && (
          <button
            type="button"
            className="rf-icon-btn"
            aria-label="Save a copy"
            title={busy === "save" ? "Saving…" : `Save a copy of ${name}`}
            disabled={busy !== null}
            onClick={() => void act("save")}
          >
            <DownloadSimpleIcon size={16} aria-hidden="true" />
          </button>
        )}
      </FileRow>
      {note && (
        <p className="rf-file-note" role="status">
          {note}
        </p>
      )}
    </div>
  );
}

/** The whole line opens the file; what else can be done with it is on top, at its end. */
function FileRow({
  label,
  art,
  title,
  name,
  meta,
  waiting = false,
  disabled,
  out = false,
  onOpen,
  children,
}: {
  label: string;
  art: React.ReactNode;
  title: string;
  name: string;
  meta: string;
  waiting?: boolean;
  disabled: boolean;
  /** It opens outside Kleio. */
  out?: boolean;
  onOpen: () => void;
  children?: React.ReactNode;
}): React.ReactElement {
  const Arrow = out ? ArrowSquareOutIcon : ArrowRightIcon;
  return (
    <div className="rf-file-row">
      <button
        type="button"
        className="rf-file-open"
        aria-label={label}
        disabled={disabled}
        onClick={onOpen}
      />
      <span className={`rf-file-art${waiting ? " is-waiting" : ""}`}>{art}</span>
      <span className="rf-file-say">
        <strong title={title}>{title}</strong>
        <small>
          {/* A row titled with the file's own name (one the reply named) says it once. */}
          {title !== name && <span title={name}>{name}</span>}
          <span>{meta}</span>
        </small>
      </span>
      {children}
      <Arrow className="rf-file-arrow" size={16} aria-hidden="true" />
    </div>
  );
}

/** The rows for every agent-folder file a message links to or names. */
export function FileCards({
  owner,
  links,
}: {
  owner: FileOwner;
  links: readonly { path: string; label: string; named?: boolean }[];
}): React.ReactElement | null {
  if (links.length === 0) return null;
  return (
    <div className="kleio-files">
      {links.map((l) => (
        <FileCard
          key={l.path}
          owner={owner}
          path={l.path}
          label={l.label}
          named={l.named === true}
        />
      ))}
    </div>
  );
}
