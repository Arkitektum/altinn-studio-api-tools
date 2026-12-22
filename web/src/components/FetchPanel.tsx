import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "../queries";
import { useAppRead, useDataElementRead, useInstanceRead } from "../reads";
import { useSession } from "../session";
import { downloadContent } from "../lib/download";
import { isPdf } from "../lib/contentType";
import { bytesFromBase64 } from "../lib/formats";
import { pairComparisons } from "../lib/comparisons";
import { dataTypeKindOf } from "../lib/dataTypeGroups";
import { validationBlockedBy } from "../lib/elementValidation";
import { heldElement } from "../lib/heldElement";
import { changeMarks, type AdvanceOutcome } from "../lib/advanceOutcome";
import { CompareSection } from "./CompareSection";
import { Dump } from "./Dump";
import { Modal } from "./Modal";
import { ReadFailureNotice } from "./Notice";
import { Explained } from "./Explained";
import { Panel } from "./Panel";
import type { DataElementInput, DataElementSummary } from "../types";
import { Icon } from "./Icon";
import { CallUrl } from "./CallUrl";

interface FetchPanelProps {
    /** Why the panel cannot be used yet, or null when it can. See lib/readiness.ts. */
    notReady: string | null;
    /** Anchor for the chain strip to scroll to. */
    id: string;
    dataGuid: string;
    onDataGuidChange: (next: string) => void;
    /**
     * The payload, which is the other half of the comparison: the xml each form was written from.
     * Passed in because it belongs to the payload panel, which is where it is edited.
     */
    payload: DataElementInput[];
    /** What the last process move on this instance did, so the elements it touched can say so. */
    advanceOutcome: AdvanceOutcome | null;
}

function describeElement(element: DataElementSummary): string {
    const bits = [element.dataType];
    if (element.filename) bits.push(element.filename);
    if (element.contentType) bits.push(element.contentType);
    if (element.size !== null) {
        bits.push(element.size < 1024 ? `${element.size} B` : `${Math.round(element.size / 1024)} kB`);
    }
    return bits.join(" · ");
}

export function FetchPanel({ notReady, id, dataGuid, onDataGuidChange, payload, advanceOutcome }: FetchPanelProps) {
    /** Whether the content that came back is open in a window of its own. */
    const [showing, setShowing] = useState(false);

    const queryClient = useQueryClient();
    const { instance, tokenId, tokenUsable, org, app, partyId, instanceGuid } = useSession();
    const { metadata } = useAppRead();
    const { dataElements, process, fetching: readingInstance, failure: instanceFailure, refetch: refetchInstance } = useInstanceRead();

    const canGetInstance = tokenUsable && Boolean(org && app && partyId && instanceGuid);
    const selected = dataElements.find((element) => element.id === dataGuid);

    /**
     * Why validating the selected element would say nothing useful, or null when it would. The
     * validation is skipped with the reason in place of its url, rather than sent at a task the
     * instance has already left.
     */
    const validateBlockedBy = validationBlockedBy(
        process,
        metadata?.metadata.dataTypes?.find((type) => type.id === selected?.dataType)
    );

    /** "new" or "changed" on what the last move touched, so finding them in the list is not a guess. */
    const marks = useMemo(() => changeMarks(advanceOutcome), [advanceOutcome]);

    const element = useDataElementRead(dataGuid, selected?.lastChanged ?? null, validateBlockedBy);

    /** Every form on the instance beside the payload element it was written from, whatever is selected. */
    const comparisons = useMemo(() => {
        const appMetadata = metadata?.metadata ?? null;
        const dataTypes = appMetadata?.dataTypes ?? [];
        const kindOf = (dataType: string) => {
            const kind = dataTypeKindOf(dataTypes, appMetadata, dataType);
            return kind === "main" || kind === "sub" ? kind : null;
        };
        return pairComparisons(dataElements, payload, kindOf);
    }, [metadata, dataElements, payload]);

    /** Held so it can be saved as a file rather than read again. */
    const fetched = useMemo(() => (element.read ? heldElement(dataGuid, element.read, selected ?? null) : null), [element.read, dataGuid, selected]);

    /**
     * A blob url for the content while it is open as a pdf, and null otherwise. Made on opening, since the window is
     * modal and the content cannot change under it, and revoked when it closes or the panel goes.
     */
    const [pdfUrl, setPdfUrl] = useState<string | null>(null);
    useEffect(
        () => () => {
            if (pdfUrl) URL.revokeObjectURL(pdfUrl);
        },
        [pdfUrl]
    );

    function showContent() {
        if (fetched?.encoding === "base64" && isPdf(fetched.contentType, fetched.content)) {
            // Typed as a pdf whatever it was stored as, so the browser opens its viewer rather than offering a download.
            setPdfUrl(URL.createObjectURL(new Blob([bytesFromBase64(fetched.content)], { type: "application/pdf" })));
        }
        setShowing(true);
    }

    function closeContent() {
        setPdfUrl(null);
        setShowing(false);
    }

    const busy = element.fetching || readingInstance;

    /**
     * Reads the selection and compares every form again as they stand, since neither waits for a
     * press. A refetch rather than an invalidation: the keys are already the right ones, and the
     * question is not whether the answers have gone stale but that they are being asked for again.
     * Active only, so the copies behind superseded edits are left alone, and a comparison with
     * nothing to compare against is disabled and so skipped.
     *
     * An instance that could not be read has no selection to read, so then it is the instance that
     * is asked for again.
     */
    function refresh() {
        if (instanceFailure) {
            refetchInstance();
            return;
        }
        element.refetch();
        for (const { stored } of comparisons) {
            void queryClient.refetchQueries({
                queryKey: [...queryKeys.dataElement(tokenId ?? "", org, app, partyId, instanceGuid, stored.id, stored.lastChanged), "compare"],
                type: "active"
            });
        }
    }

    return (
        <Panel
            notReady={notReady}
            tone="element"
            id={id}
            title="Data element"
            icon="download"
            aside={
                instanceGuid ? (
                    <span className="row" style={{ gap: 6 }}>
                        <span className="badge" title={`${partyId}/${instanceGuid}`}>
                            {instanceGuid.slice(0, 8)}
                        </span>
                        {/* Nothing here waits for a press, so the only button left is the one
                            that asks again: for an element the app has changed underneath us. */}
                        <button
                            type="button"
                            className="btn btn--get"
                            onClick={refresh}
                            disabled={busy || !canGetInstance || !(dataGuid || instanceFailure)}
                        >
                            {busy ? <span className="btn__spinner" /> : <Icon name="refresh" />}
                            Refresh
                        </button>
                    </span>
                ) : undefined
            }
        >
            <Explained className="below-m" lead="Pick a data element to read and validate it.">
                The list is the data elements on the instance selected in Instances. Every form on the instance is compared at the foot of this panel,
                whichever is picked.
            </Explained>

            {/* There is nothing to pick from until an instance read has listed its data elements. */}
            {dataElements.length > 0 ? (
                <>
                    <div className="field above-l">
                        <label htmlFor="dataGuid">Data element</label>
                        {/* The guid on hover rather than on a line of its own: the urls below carry it too, and the run log in full. */}
                        <select id="dataGuid" value={dataGuid} title={selected?.id} onChange={(event) => onDataGuidChange(event.target.value)}>
                            <option value="">Pick one of {dataElements.length}</option>
                            {dataElements.map((element) => (
                                <option key={element.id} value={element.id}>
                                    {marks.has(element.id) ? `${marks.get(element.id)} · ${describeElement(element)}` : describeElement(element)}
                                </option>
                            ))}
                        </select>
                    </div>

                    {dataGuid && (
                        <p className="field__hint above-s">
                            Read and validated on its own when you pick one, the way selecting an instance reads that:
                            <br />
                            <CallUrl method="GET" url={`${instance}/data/${dataGuid}`} />
                            <br />
                            {/* The second line is not a call to make while the first is, so it says so. */}
                            {validateBlockedBy ? (
                                <span style={{ color: "var(--warn)" }}>{validateBlockedBy}</span>
                            ) : (
                                <>
                                    {/* Altinn 9 removed .../data/{guid}/validate, so this is the instance's, kept to this element. */}
                                    <CallUrl method="GET" url={`${instance}/validate`} />
                                </>
                            )}
                        </p>
                    )}

                    {/*
                     * What came back. One button, since a body is worth reading at full size and
                     * not in a column this wide: the window it opens holds the copy and the
                     * download, the way a run log step holds its own.
                     */}
                    {fetched && (
                        <>
                            <div className="row above-m">
                                <button type="button" className="btn btn--ghost" onClick={showContent} aria-haspopup="dialog">
                                    <Icon name="eye" />
                                    Show content
                                </button>
                                <span className="field__hint flush">
                                    {fetched.filename} · {fetched.contentType ?? "unknown type"} · {fetched.size} B
                                </span>
                            </div>

                            {showing && (
                                <Modal
                                    title={fetched.filename}
                                    className={pdfUrl ? "modal--pdf" : undefined}
                                    aside={
                                        <>
                                            {pdfUrl && (
                                                <a href={pdfUrl} target="_blank" rel="noreferrer" className="btn btn--ghost">
                                                    Open in new tab
                                                </a>
                                            )}
                                            <button
                                                type="button"
                                                className="btn btn--ghost"
                                                onClick={() =>
                                                    fetched &&
                                                    downloadContent(fetched.filename, fetched.content, fetched.encoding, fetched.contentType)
                                                }
                                            >
                                                <Icon name="download" />
                                                Download
                                            </button>
                                        </>
                                    }
                                    bodyClassName={pdfUrl ? "modal__frame" : "modal__stack"}
                                    onClose={closeContent}
                                >
                                    {pdfUrl ? (
                                        // The browser's own viewer at 100%, the way the Pdf panel shows a render. See PdfModal.
                                        <iframe src={`${pdfUrl}#zoom=100`} title={fetched.filename} />
                                    ) : fetched.encoding === "utf8" ? (
                                        // The label carries what it is, since the title carries what it is called.
                                        <Dump
                                            label={`${fetched.contentType ?? "unknown type"} · ${fetched.size} B`}
                                            text={fetched.content}
                                            contentType={fetched.contentType}
                                        />
                                    ) : (
                                        // Base64 on screen is the encoding rather than the file, and copying it
                                        // would hand over the encoding too. Downloading is the only useful thing.
                                        <p className="field__hint">
                                            {fetched.size} bytes of {fetched.contentType ?? "an unknown type"}, which is a file rather than text.
                                            Download it to see what it is.
                                        </p>
                                    )}
                                </Modal>
                            )}
                        </>
                    )}
                </>
            ) : instanceFailure ? (
                <ReadFailureNotice what="the instance" failure={instanceFailure} />
            ) : readingInstance ? (
                <p className="field__hint">Reading the instance…</p>
            ) : (
                <p className="field__hint">No data elements on it yet. A new instance gets its form data element when it is created.</p>
            )}

            {element.failure && <ReadFailureNotice what="the data element" failure={element.failure} />}

            {/* Inside the panel, because it compares the elements the select above lists. */}
            {dataElements.length > 0 && <CompareSection pairs={comparisons} />}
        </Panel>
    );
}
