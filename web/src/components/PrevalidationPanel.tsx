import type { Dispatch, SetStateAction } from "react";
import { useAppRead } from "../reads";
import { usePrevalidation } from "../writes";
import { preferredContentType } from "../lib/contentType";
import { prevalidationCounts, verdictOf } from "../lib/chain";
import { contentIssues, documentsToAdd, outstandingOf, summarisePrevalidation } from "../lib/validationReport";
import { ErrorNotice } from "./Notice";
import { Panel } from "./Panel";
import type { DataElementInput } from "../types";
import { Icon } from "./Icon";
import { LanguagePicker } from "./LanguagePicker";
import { withLanguage, type RequestLanguage } from "../lib/requestLanguage";

interface PrevalidationPanelProps {
    /** Why the panel cannot be used yet, or null when it can. See lib/readiness.ts. */
    notReady: string | null;
    dataElements: DataElementInput[];
    /** For Add them, which appends one element per document the service still wants. */
    onChange: Dispatch<SetStateAction<DataElementInput[]>>;
    /** Sent to the service as `spraak`, the language its messages come back in. */
    language: RequestLanguage;
    onLanguageChange: (language: RequestLanguage) => void;
}

/** Names in a sentence: "a", "a and b", "a, b and c". */
function list(names: string[]): string {
    return names.join(", ").replace(/, ([^,]*)$/, " and $1");
}

/**
 * What a submission of this payload would be missing, asked before it is sent.
 *
 * The one call this tool makes that leaves the machine, which is why it waits to be pressed and
 * says where it goes. What it answers is what a refused submit would have told you, read before the
 * submit rather than after, and the app's own `minCount` cannot answer it: what an app declares is
 * not what the validation insists on.
 *
 * A panel of its own rather than a section of Payload, because it is a step you take between
 * writing the payload and posting it, and the rail says so.
 *
 * Rendered only where a service is configured. Switched off is not a step you skipped, so there is
 * nothing to show rather than a panel permanently waiting. See App.tsx.
 */
export function PrevalidationPanel({ notReady, dataElements, onChange, language, onLanguageChange }: PrevalidationPanelProps) {
    const { metadata: appMetadata } = useAppRead();
    const dataTypes = appMetadata?.metadata.dataTypes ?? [];

    const { prevalidation, blockedBy, url, asking, error, ask: onValidationReport } = usePrevalidation(dataElements, language);

    /**
     * Which documents this submission needs, as the validation service answered it. Nothing here
     * counts a `minCount`: what an app declares is not what the validation insists on, which is
     * why the question is asked of the service at all. See lib/validationReport.ts.
     */
    const requirements = prevalidation?.requirements;
    const outstanding = requirements ? outstandingOf(requirements) : [];
    /** Recommended and not here, by the name the message leads with where it offers a choice. */
    const advised = (requirements?.recommended ?? [])
        .filter((requirement) => !requirement.satisfied)
        .map((requirement) => requirement.dataTypes[0] as string);
    /**
     * What the report says about the form itself rather than about what is attached to it.
     *
     * The errors are listed, whether or not a document is missing. Nothing here can be added from
     * this panel, which was the reason they were only counted, but a submission with every document
     * attached and an empty field in the form is still one that would be refused, and "one thing
     * about the form's own content" does not say which thing. The warnings stay a count: they are
     * the larger half of a long report and the run log has all of it.
     */
    const contentErrors = requirements ? contentIssues(requirements, "error") : [];
    const contentWarnings = requirements ? contentIssues(requirements, "warning").length : 0;

    /**
     * The whole report, which is what the notice below is coloured by and what it leads with.
     *
     * The same summary the rail is built from, through the same two functions, so the notice and the
     * rail cannot disagree about a report. Reading it twice costs nothing, since the report is in the
     * cache.
     */
    const summary = summarisePrevalidation(prevalidation);
    const verdict = verdictOf(summary);
    const tone = verdict === "error" ? "notice--bad" : verdict === "warning" ? "notice--warn" : verdict === "clean" ? "notice--ok" : "";

    /**
     * Appends one element per document still wanted, which the example picker fills in on mount:
     * the body of a folded element is hidden rather than left unrendered, so the picker is there
     * to do it.
     */
    function addMissing() {
        const added = documentsToAdd(requirements?.required ?? []).map((dataType) => ({
            dataType,
            content: "",
            contentType: preferredContentType(dataTypes.find((type) => type.id === dataType)?.allowedContentTypes ?? []),
            // Folded, and so is everything already in the list. Four documents arriving at once is
            // a list to look down, and four open editors is one element and a scrollbar.
            collapsed: true
        }));
        onChange((current) => [...current.map((element) => ({ ...element, collapsed: true })), ...added]);
    }

    return (
        <Panel icon="shield" id="panel-prevalidation" notReady={notReady} tone="prevalidation" title="Prevalidation">
            <LanguagePicker id="prevalidationLanguage" className="below-m" value={language} onChange={onLanguageChange} />
            {/*
             * The shape of the post button below it, because it is the step before it and the main
             * thing to press in this panel. It was outlined in the POST green it sends, which is the
             * rule for a button that makes a request and not the rule for the one action a panel is
             * for: primacy wins where the two disagree, which is why Post is filled rather than
             * green as well.
             */}
            <button
                type="button"
                className="btn btn--primary btn--fire"
                onClick={onValidationReport}
                disabled={asking || Boolean(blockedBy)}
                title={blockedBy ?? undefined}
            >
                {asking ? <span className="btn__spinner" /> : <Icon name="shield" />}
                Prevalidate
            </button>
            <p className="field__hint below-0">
                {blockedBy ? (
                    <span style={{ color: "var(--warn)" }}>{blockedBy}</span>
                ) : (
                    <>
                        Asks the DIBK validation service what this submission is missing, which it knows and the app's own <code>minCount</code> does
                        not. It leaves your machine, and no token goes with it.
                    </>
                )}
                <br />
                <span className="method method--post">POST</span> {url ? withLanguage(url, "spraak", language) : url}
            </p>

            {/*
             * The answer, under the button that asked for it. Only the part about documents: a rule
             * about what is inside the form names no payload element, so it is counted and left to
             * the run log, where the whole report is.
             */}
            {requirements && (
                <div className={["notice", tone, "above-m"].filter(Boolean).join(" ")}>
                    {prevalidation?.stale && (
                        <p className="above-0 below-s">
                            <strong>The payload has changed since it was prevalidated.</strong> The service reads the form to decide which documents
                            its rules ask for, so run it again to be sure.
                        </p>
                    )}
                    {prevalidation?.superseded && (
                        <p className="above-0 below-s">
                            <strong>This is from an earlier run.</strong> The last prevalidation got no answer from the service, so this is what it
                            said before. The run log has what happened.
                        </p>
                    )}
                    {(prevalidation?.refused?.length ?? 0) > 0 && (
                        <p className="above-0 below-s">
                            <strong>Partial report.</strong> The service would not answer about {prevalidation?.refused?.join(", ")}, so whatever it
                            would have found there is missing below.
                        </p>
                    )}

                    {/*
                     * What it found, in the rail's own words, so the two can be read against each
                     * other. Only where there is something: under a green notice saying nothing is
                     * missing, "nothing missing" is the same sentence twice.
                     */}
                    {verdict && verdict !== "clean" && (
                        <p className="above-0 below-s">
                            <strong>{prevalidationCounts(summary)}</strong>
                        </p>
                    )}

                    {outstanding.length === 0 ? (
                        <>The validation service asks for no document this {requirements.soknadtype} submission does not have.</>
                    ) : (
                        <div className="row" style={{ gap: 10, alignItems: "flex-start" }}>
                            <div style={{ flex: 1 }}>
                                The validation service wants {outstanding.length === 1 ? "one more document" : `${outstanding.length} more documents`}{" "}
                                in this {requirements.soknadtype} submission:
                                <ul>
                                    {outstanding.map((requirement) => (
                                        <li key={requirement.dataTypes.join("|")}>
                                            {/* Alternatives, where the rule takes any one of them. */}
                                            <strong>{requirement.dataTypes.join(" or ")}</strong>
                                            {requirement.checklistReference && <span className="badge">{requirement.checklistReference}</span>}
                                            <span className="notice__why">
                                                {requirement.message}
                                                {!requirement.known && " This app declares no data type by that name, so it cannot be added here."}
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                            </div>
                            {documentsToAdd(requirements.required).length > 0 && (
                                <button type="button" className="btn btn--ghost" onClick={addMissing}>
                                    Add {documentsToAdd(requirements.required).length === 1 ? "it" : "them"}
                                </button>
                            )}
                        </div>
                    )}

                    {/* Named only, since a recommendation you decide against should be one line. */}
                    {advised.length > 0 && <p className="above-s below-0">It also recommends {list(advised)}.</p>}

                    {contentErrors.length > 0 && (
                        <>
                            <p className="above-s below-0">
                                And {contentErrors.length === 1 ? "one error" : `${contentErrors.length} errors`} about the form&rsquo;s own content
                                rather than about what is attached to it:
                            </p>
                            <ul>
                                {contentErrors.map((issue, position) => (
                                    // The position is part of the key, since one rule can find the same thing
                                    // wrong in several places and nothing else need tell the findings apart.
                                    <li key={`${issue.fromForm}|${issue.rule}|${issue.reference}|${position}`}>
                                        {/* The sentence leads, where a document's own name leads above: there is no
                                            element to add here, so what the rule says is the whole of the finding. */}
                                        {issue.message}
                                        {/* Only where it is not the main form. The service calls a subform its own
                                            submission type, so without this a finding in one reads as a problem with
                                            the form the panel is about. */}
                                        {issue.fromForm && issue.fromForm !== requirements.mainFormName && (
                                            <span className="badge badge--sub">{issue.fromForm}</span>
                                        )}
                                        {issue.checklistReference && <span className="badge">{issue.checklistReference}</span>}
                                        {(issue.xpathField ?? issue.reference) && (
                                            <span className="notice__why">{issue.xpathField ?? issue.reference}</span>
                                        )}
                                    </li>
                                ))}
                            </ul>
                        </>
                    )}

                    {contentWarnings > 0 && (
                        <p className="above-s below-0">
                            And {contentWarnings === 1 ? "one warning" : `${contentWarnings} warnings`} about the form&rsquo;s own content, which the
                            run log has in full.
                        </p>
                    )}
                </div>
            )}

            {error ? (
                <div className="above-m">
                    <ErrorNotice error={error} />
                </div>
            ) : null}
        </Panel>
    );
}
