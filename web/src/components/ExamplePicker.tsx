import { useCallback, useEffect, useId, useRef, useState } from "react";
import { api, ApiError } from "../api";
import { useSession } from "../session";
import type { ExampleContent, ExampleGroup } from "../types";
import { Icon } from "./Icon";

/** One selectable example, flattened out of the group it came from. */
export interface ExampleOption {
    kind: ExampleGroup["kind"];
    /** Data type for forms and subforms, content type for attachments. */
    group: string;
    name: string;
    label: string;
    sizeBytes: number;
    contentType: string;
}

interface ExamplePickerProps {
    dataType: string;
    options: ExampleOption[];
    /** Suppresses the automatic load, so restored or hand-written content is never overwritten. */
    hasContent: boolean;
    /**
     * And so does this, for an element out of a saved payload. Empty there means the payload said
     * empty, either deliberately or because the example it pointed at has gone.
     */
    autoLoad: boolean;
    onLoad: (file: ExampleContent, option: ExampleOption) => void;
}

function formatSize(bytes: number): string {
    return bytes < 1024 ? `${bytes} B` : `${Math.round(bytes / 1024)} kB`;
}

function describe(option: ExampleOption): string {
    // Attachment dummies are all called the same thing, so the content type is what tells them
    // apart. Form examples have meaningful names already.
    const parts = option.kind === "attachment" ? [option.contentType] : [option.label, option.contentType];
    return `${parts.join(" · ")} · ${formatSize(option.sizeBytes)}`;
}

/**
 * The testmotor could not be read for this data type, said in one line, with the reason behind a "More".
 *
 * The reason is the testmotor client's own message, which names the url and quotes up to 200 characters of what came
 * back, often an error body in JSON. That is worth having when you go looking and in the way the rest of the time, so
 * it opens in place as it was written, in the code face. The url is put in front when the reason does not name it.
 */
function SourceFailure({ dataType, url, reason }: { dataType: string; url: string; reason: string }) {
    const [open, setOpen] = useState(false);
    const id = useId();
    const detail = !url || reason.includes(url) ? reason : `${url}: ${reason}`;

    return (
        <div className="notice notice--bad">
            No example data for <strong>{dataType}</strong>: the testmotor could not be read.{" "}
            <button
                type="button"
                className="explained__toggle"
                aria-expanded={open}
                aria-controls={id}
                onClick={() => setOpen((current) => !current)}
            >
                {open ? "Less" : "More"}
            </button>
            <div id={id} className="notice__detail" hidden={!open}>
                {detail}
            </div>
        </div>
    );
}

/**
 * Loads a shipped example into a data element.
 *
 * The parent keys this component on the data type, so a mount means the data type just changed.
 * That is when the first example is loaded automatically, or as soon as it arrives if it has not
 * yet, giving every element something valid to post without a second click.
 */
export function ExamplePicker({ dataType, options, hasContent, autoLoad, onLoad }: ExamplePickerProps) {
    // Read rather than passed in: the main form examples belong to an app, and the session is
    // already where every panel reads which app that is.
    const { org, app, exampleSource } = useSession();
    const [selected, setSelected] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const autoLoaded = useRef(false);
    /** The load whose answer is still wanted: the last one asked for, and none once the picker is gone. */
    const wanted = useRef<object | null>(null);

    const first = options[0];

    const load = useCallback(
        async (name: string) => {
            const option = options.find((entry) => entry.name === name);
            if (!option) return;
            const request = {};
            wanted.current = request;
            setBusy(true);
            setError(null);
            try {
                const file = await api.getExampleFile({
                    kind: option.kind,
                    group: option.group,
                    name: option.name,
                    org,
                    app
                });
                // The data type may have been changed meanwhile, and this file belongs to the old one.
                if (wanted.current !== request) return;
                setSelected(name);
                onLoad(file, option);
            } catch (caught) {
                if (wanted.current === request) setError(caught instanceof ApiError ? caught.message : String(caught));
            } finally {
                if (wanted.current === request) setBusy(false);
            }
        },
        [options, onLoad, org, app]
    );

    useEffect(() => {
        // On mount, and again when the first example arrives, since the examples are often still
        // on their way when the data type changes. Never on content changes, which would pull the
        // example back in every time the operator cleared or edited the field, and only ever once.
        if (autoLoaded.current || !first || hasContent || !autoLoad) return;
        autoLoaded.current = true;
        void load(first.name);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [first?.name]);

    useEffect(
        () => () => {
            wanted.current = null;
            // StrictMode takes the picker down and up again in development, and the load dropped here is then made again.
            autoLoaded.current = false;
        },
        []
    );

    if (!dataType) {
        return <p className="field__hint">Pick a data type to see its example files.</p>;
    }

    if (options.length === 0) {
        // The form and subform examples come from the testmotor, so "there are none" and "it could
        // not be read" are different answers and the second one is the one worth reading. Only this
        // data type's own failure is told: an attachment whose content type has no dummy has nothing
        // to do with a subform that could not be downloaded.
        const reason = exampleSource?.errors?.[dataType];
        if (reason) {
            return <SourceFailure dataType={dataType} url={exampleSource?.url ?? ""} reason={reason} />;
        }
        return (
            <p className="field__hint">
                No example data for <strong>{dataType}</strong>.
            </p>
        );
    }

    const chosen = options.find((option) => option.name === selected);

    return (
        <div className="example">
            <div className={`example__row${hasContent ? "" : " example__row--empty"}`}>
                <select
                    value={selected}
                    onChange={(event) => {
                        setSelected(event.target.value);
                        void load(event.target.value);
                    }}
                    aria-label={`Example data for ${dataType}`}
                    disabled={busy}
                >
                    <option value="">
                        Load example ({options.length} for {dataType})
                    </option>
                    {options.map((option) => (
                        <option key={option.name} value={option.name}>
                            {describe(option)}
                        </option>
                    ))}
                </select>
                {selected && (
                    <button
                        type="button"
                        className="btn btn--get"
                        onClick={() => void load(selected)}
                        disabled={busy}
                        title="Re-load the file, discarding your edits"
                    >
                        {busy ? <span className="btn__spinner" /> : <Icon name="refresh" label="Re-load this example" />}
                    </button>
                )}
            </div>
            {error && <div className="notice notice--bad above-s">{error}</div>}
            {chosen && !error && chosen.kind === "subform" && <p className="field__hint">subform data</p>}
        </div>
    );
}
