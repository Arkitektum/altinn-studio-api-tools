import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import { queryKeys } from "./queries";
import { useAppRead, useInstanceRead, type InstanceRead } from "./reads";
import { usePrevalidation } from "./writes";
import { summarisePrevalidation } from "./lib/validationReport";
import { useRunLog } from "./runLog";
import { useSession } from "./session";
import { splitPastedInstanceId } from "./lib/instanceId";
import { bytesFromBase64 } from "./lib/formats";
import { logFromAdvance, logFromPdf } from "./lib/logResults";
import { advanceFailure } from "./lib/processAction";
import { withIdentity } from "./lib/formIdentity";
import { withAppDefaults } from "./lib/payloadDefaults";
import { identityFor } from "./lib/identity";
import { processLabel } from "./lib/format";
import { fingerprintInstance, pdfStand } from "./lib/pdfCache";
import { pdfTargetKey, type PdfTargetOption } from "./lib/pdfTargets";
import type { RequestLanguage } from "./lib/requestLanguage";
import { neededExamples, refKey, removePayload, restoreElements, toSavedPayload, upsertPayload } from "./lib/savedPayloads";
import { useLocalStorage, writeStored } from "./lib/useLocalStorage";
import { readiness } from "./lib/readiness";
import { buildOutcome, describeChanges, firstToCheck, type AdvanceOutcome } from "./lib/advanceOutcome";
import type { PrevalidationSummary } from "./lib/chain";
import { Chain } from "./components/Chain";
import { ErrorNotice } from "./components/Notice";
import { FetchPanel } from "./components/FetchPanel";
import { PdfPanel } from "./components/PdfPanel";
import { InstancesPanel } from "./components/InstancesPanel";
import { PayloadPanel } from "./components/PayloadPanel";
import { PrevalidationPanel } from "./components/PrevalidationPanel";
import { PostPanel } from "./components/PostPanel";
import { ProcessPanel } from "./components/ProcessPanel";
import { RunLog } from "./components/RunLog";
import { PdfModal, type PdfPreview } from "./components/PdfModal";
import { ValidationPanel } from "./components/ValidationPanel";
import { TargetPanel } from "./components/TargetPanel";
import { TokenPanel } from "./components/TokenPanel";
import type {
    DataElementInput,
    DataElementSummary,
    ExampleContent,
    InstanceSummary,
    ProcessSummary,
    ReadInstanceResult,
    SavedPayload,
    ValidateResult
} from "./types";
import { Icon } from "./components/Icon";

const EMPTY_ELEMENT: DataElementInput = { dataType: "", content: "" };

/** What the instance query answers with: the read and the validation that went with it. */
interface InstanceAnswer {
    read: ReadInstanceResult;
    validated: ValidateResult | null;
}

/** What the Process panel says while there is no process to show. */
function processWaitsFor({ read, fetching, failure }: InstanceRead): string {
    if (failure && !fetching) return "Needs the instance, which could not be read. The Data element panel says why.";
    return read?.ok ? "The instance has no process." : "Reading the instance…";
}

export function App() {
    const queryClient = useQueryClient();

    /*
     * Who the tool is, where it is pointed, and what the server says. Read rather than held: the
     * session provider above owns it, so the panels below read the same thing this does instead of
     * being handed pieces of it. See session.tsx.
     */
    const {
        activeToken,
        tokenId: activeTokenId,
        tokenUsable,
        tokens,
        setPreferredTokenId,
        org,
        app,
        partyId: instanceOwnerPartyId,
        instanceGuid,
        setOrg,
        setApp,
        setPartyId: setInstanceOwnerPartyId,
        setInstanceGuid,
        appHost,
        serverConfig,
        localtest,
        catalogue,
        exampleGroups,
        bootError
    } = useSession();

    const runLog = useRunLog();
    const appendLog = runLog.append;

    // The party value this session last filled in from a token claim. See the effect below.
    const [autoFilledParty, setAutoFilledParty] = useLocalStorage<string | null>("partyAutoFilledFrom", null);
    const [dataElements, setDataElements] = useLocalStorage<DataElementInput[]>("dataElements", [EMPTY_ELEMENT]);
    /** Whole payloads kept for later, newest first. See lib/savedPayloads.ts for what is kept. */
    const [savedPayloads, setSavedPayloads] = useLocalStorage<SavedPayload[]>("savedPayloads", []);
    /** What the last load had to say, an example that has gone since being the case worth saying. */
    const [payloadLoadNotice, setPayloadLoadNotice] = useState<string | null>(null);
    const [advanceProcess, setAdvanceProcess] = useLocalStorage("advanceProcess", false);

    const appRead = useAppRead();
    const metadata = appRead.metadata;
    const parties = appRead.parties;

    /**
     * The rendered pdf, held as a blob url. Only one at a time: rendering again replaces it, and
     * the old url is revoked so the blob can be collected.
     *
     * Kept after the window is closed, which is why the window has a flag of its own, so looking at
     * the same document twice does not mean rendering it twice.
     */
    const [pdfPreview, setPdfPreview] = useState<PdfPreview | null>(null);
    const [pdfOpen, setPdfOpen] = useState(false);
    /**
     * Which language the app and the validation service are asked to answer in: the pdf preview,
     * process/next in the Process panel and in a run, and prevalidation. One choice for all of them,
     * shown by a picker in each. Kept, since it is a preference rather than a view, and under the key
     * it had when only the pdf used it, so a choice made then still stands.
     */
    const [language, setLanguage] = useLocalStorage<RequestLanguage>("pdfLanguage", "nb");

    /** Which data element the operator picked. Empty means whichever the instance lists first. */
    const [preferredDataGuid, setPreferredDataGuid] = useState("");

    /**
     * The instance on screen, for the pdf render to compare against. A callback closes over the
     * render that started it, and what a late answer has to be checked against is the selection
     * now. Set by hand as well, where a flow moves the selection and reads it back without a
     * render in between.
     */
    const shownInstance = useRef(instanceGuid);
    useEffect(() => {
        shownInstance.current = instanceGuid;
    });

    const instanceRead = useInstanceRead();
    const instanceDataElements = instanceRead.dataElements;
    /** Where the instance stands, from the last read or process move. */
    const instanceProcess = instanceRead.process;

    /**
     * The instance as it stands, and where the pdf in hand is against it.
     *
     * A render is the most expensive read the tool makes, so it is only asked for again once
     * something it would render has moved. See lib/pdfCache.ts for what counts as moved.
     */
    const pdfFingerprint = useMemo(
        () => fingerprintInstance({ dataElements: instanceDataElements, process: instanceProcess }),
        [instanceDataElements, instanceProcess]
    );
    const pdfHeld = pdfStand(pdfPreview?.fingerprint ?? null, pdfFingerprint);

    /**
     * The data element the Inspect column is about: the one picked, or the first the instance has.
     *
     * Derived the way the token in use is, so a newly read instance shows its first element, and an
     * element that did not survive a process move falls back to the first without anything checking.
     */
    const selectedElement = instanceDataElements.find((element) => element.id === preferredDataGuid) ?? instanceDataElements[0] ?? null;
    const dataGuid = selectedElement?.id ?? "";

    const selectedDataType = selectedElement?.dataType ?? "";

    /**
     * What the last process move did to the data elements, until another move replaces it. Only
     * ever about the instance it was made on, so selecting another hides it rather than clearing it:
     * going back to that instance before checking still has it waiting.
     */
    const [advanceOutcome, setAdvanceOutcome] = useState<AdvanceOutcome | null>(null);
    const shownOutcome = advanceOutcome?.instanceGuid === instanceGuid && instanceGuid ? advanceOutcome : null;
    /** "1 new" while there is something the move did that you have not been back to look at. */
    const toCheck = shownOutcome && !shownOutcome.checked ? describeChanges(shownOutcome) : null;

    /**
     * Picking another data element is a different key, so nothing here has to be dropped by hand.
     *
     * Picking one is also going back to look, so it settles a move's follow-up the way the Check
     * button does.
     */
    const changeDataGuid = useCallback((next: string) => {
        setPreferredDataGuid(next);
        setAdvanceOutcome((current) => (current && !current.checked ? { ...current, checked: true } : current));
    }, []);

    /**
     * The Process panel's way back up: the first element the move touched, selected, and the panel
     * it is in scrolled to. Focus goes to the select, so a keyboard is left where the eye is.
     */
    const checkAdvance = useCallback(() => {
        const first = shownOutcome ? firstToCheck(shownOutcome) : null;
        if (first) setPreferredDataGuid(first);
        setAdvanceOutcome((current) => (current ? { ...current, checked: true } : current));
        document.getElementById("panel-data-element")?.scrollIntoView({ behavior: "smooth", block: "start" });
        document.getElementById("dataGuid")?.focus({ preventScroll: true });
    }, [shownOutcome]);

    /** Replaces the held preview, revoking the previous blob url so it is not leaked. */
    const showPdf = useCallback((next: PdfPreview | null) => {
        setPdfPreview((current) => {
            if (current) URL.revokeObjectURL(current.url);
            return next;
        });
        // A fresh render opens; dropping the held one shuts the window it was in.
        setPdfOpen(next !== null);
    }, []);

    const clearPdf = useCallback(() => showPdf(null), [showPdf]);

    /**
     * Points the tool at an instance, or at none.
     *
     * The data element list, the process and which element is selected follow on their own: they
     * are the instance query and a preference read against it, both keyed on the guid this is
     * setting. What is cleared here is the state that is nobody's answer, the issues and the pdf,
     * which nothing would drop on its own.
     */
    const selectInstance = useCallback(
        (instance: InstanceSummary | null) => {
            const guid = instance?.instanceGuid ?? "";
            if (guid !== instanceGuid) {
                runLog.clearValidations();
                clearPdf();
            }
            setInstanceGuid(guid);
            // The party follows the instance, since a listing is per party and a row knows its own.
            if (instance) setInstanceOwnerPartyId(instance.instanceOwnerPartyId);
        },
        [instanceGuid, runLog, clearPdf, setInstanceGuid, setInstanceOwnerPartyId]
    );

    /**
     * An instance reached by its guid rather than by a row, for one the active list leaves out.
     * A pasted "510001/guid" pair brings its party with it, and a bare guid belongs to the party
     * already chosen.
     */
    const selectTypedInstance = useCallback(
        (value: string) => {
            const { partyId, guid } = splitPastedInstanceId(value);
            selectInstance(
                guid
                    ? {
                          id: `${partyId ?? instanceOwnerPartyId}/${guid}`,
                          instanceOwnerPartyId: partyId ?? instanceOwnerPartyId,
                          instanceGuid: guid,
                          lastChanged: null,
                          lastChangedBy: null,
                          // Nothing has said where it stands, and a guid alone does not.
                          state: "active"
                      }
                    : null
            );
        },
        [instanceOwnerPartyId, selectInstance]
    );

    /** A party of its own, since choosing one drops the instance that belonged to the last. */
    const changeParty = useCallback(
        (next: string) => {
            setInstanceOwnerPartyId(next);
            if (next !== instanceOwnerPartyId) selectInstance(null);
        },
        [instanceOwnerPartyId, setInstanceOwnerPartyId, selectInstance]
    );

    /** Another app, by org and app, which drops the instance that belonged to the last one. */
    const changeTarget = useCallback(
        (nextOrg: string, nextApp: string) => {
            setOrg(nextOrg);
            setApp(nextApp);
            if (nextOrg !== org || nextApp !== app) selectInstance(null);
        },
        [org, app, setOrg, setApp, selectInstance]
    );

    /*
     * Held rather than spelled out again each render, because the fallback is a fresh empty array
     * every time and several memos below list this in their dependencies. One of them would never
     * hit while the app is unprobed, which is exactly when it is cheapest to be wrong about.
     */
    const dataTypes = useMemo(() => metadata?.metadata.dataTypes ?? [], [metadata]);

    /**
     * Who the payload is from: the party being acted for, or the token's own claim before the app
     * has been read for its parties. Written into the form data as it is loaded, and sent to the
     * validation service as the submitter, which is the same fact told twice on purpose.
     */
    const identity = useMemo(() => identityFor(parties, instanceOwnerPartyId, activeToken), [parties, instanceOwnerPartyId, activeToken]);

    const catalogueEntry = useMemo(() => catalogue.find((entry) => entry.org === org && entry.app === app) ?? null, [catalogue, org, app]);

    /**
     * What to offer in the data-type field before the app has been probed: the catalogue's view of
     * this app if we know it, otherwise every data type we have example files for.
     */
    const suggestedDataTypes = useMemo(() => {
        if (catalogueEntry) {
            return [catalogueEntry.dataType, ...catalogueEntry.subForms.map((subform) => subform.dataType)];
        }
        // Attachment groups are keyed by content type, so they are not data type suggestions.
        return exampleGroups.filter((group) => group.kind !== "attachment").map((group) => group.key);
    }, [catalogueEntry, exampleGroups]);

    /**
     * Keep the instance owner in step with the token's own party claim, which for a LocalTest user
     * is almost always the party you want.
     *
     * Only fills an empty field or replaces a value this effect put there itself, so a party typed
     * by hand survives a token switch. Acting on behalf of another party is a real case.
     *
     * The marker is persisted rather than kept in a ref, because otherwise a party restored from a
     * previous session would look hand-typed and switching user would leave the wrong party behind.
     */
    useEffect(() => {
        const claim = activeToken?.partyId;
        if (!claim) return;
        if (instanceOwnerPartyId && instanceOwnerPartyId !== autoFilledParty) return;
        if (instanceOwnerPartyId !== claim) setInstanceOwnerPartyId(claim);
        if (autoFilledParty !== claim) setAutoFilledParty(claim);
    }, [activeToken, instanceOwnerPartyId, setInstanceOwnerPartyId, autoFilledParty, setAutoFilledParty]);

    /**
     * Puts the test user into the form data, so the submission is from whoever the token is.
     *
     * Only elements still holding a shipped example unedited, which is what `example` marks: an
     * example is data to work from and this is part of loading it, but text you wrote or a file you
     * picked is yours and is left alone. An edit clears the marker, so the tool stops writing into
     * an element the moment you start.
     *
     * Here rather than at the example picker, because who you are arrives on its own schedule. The
     * app is read for its parties while the first example is already loading, and the party can
     * change afterwards. Running it again on every change keeps the two in step, and it settles
     * after one pass: writing the same identity into a form it is already in changes nothing, and
     * an unchanged list is returned as it was.
     */
    useEffect(() => {
        if (!identity) return;
        setDataElements((current) => withIdentity(current, identity));
    }, [identity, dataElements, setDataElements]);

    /**
     * And what the app declares, filled into the payload: its form data type where nothing has been
     * chosen, and a content type on any element without one.
     *
     * On the answer rather than on the way out of the request that fetched it, so no call holds a
     * payload from an earlier render to write back over this one. `withAppDefaults` returns the list it was given when there is
     * nothing to add, so running again on every answer costs nothing and settles after one pass.
     */
    useEffect(() => {
        if (dataTypes.length === 0) return;
        setDataElements((current) => withAppDefaults(current, dataTypes));
    }, [dataTypes, setDataElements]);

    /**
     * Keeps the payload as it stands, under a name.
     *
     * localStorage can refuse, and a payload holding a file picked off disk is the way to make it:
     * base64 of a few megabytes fills a quota that everything else in here is nowhere near. The
     * refusal is worth saying out loud rather than losing the save silently.
     */
    function savePayload(name: string) {
        const payload = toSavedPayload({
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            name,
            savedAt: new Date().toISOString(),
            org,
            app,
            elements: dataElements
        });
        const next = upsertPayload(savedPayloads, payload);
        // Written here first rather than left to the setter, which cannot report a refusal back.
        if (!writeStored("savedPayloads", next)) {
            setPayloadLoadNotice(
                "The browser would not store that payload. An element holding a file picked off disk is usually why: its bytes are kept in full, " +
                    "where an example is only a reference. Remove it, or load it from disk again after loading the payload."
            );
            return;
        }
        setSavedPayloads(next);
        setPayloadLoadNotice(null);
    }

    /**
     * Puts a saved payload back, reading every example it points at as the file stands now. One
     * that has gone since leaves its element behind, empty, and is named in the notice: a payload
     * quietly one element short would post quietly too.
     */
    async function loadPayload(payload: SavedPayload) {
        const files = new Map<string, ExampleContent>();
        await Promise.all(
            neededExamples(payload).map(async (ref) => {
                try {
                    // The app as selected now, not as it was when the payload was saved: a saved
                    // payload is a pointer at the examples, and it is read as they stand today.
                    files.set(refKey(ref), await api.getExampleFile({ ...ref, org, app }));
                } catch {
                    /* left out of the map, which is what marks it missing below */
                }
            })
        );

        const { elements, missing } = restoreElements(payload, files);
        setDataElements(elements);
        setPayloadLoadNotice(
            missing.length === 0
                ? null
                : `Loaded "${payload.name}" without ${missing.length === 1 ? "one example that is" : `${missing.length} examples that are`} no longer on disk: ${missing.join(", ")}. ` +
                      "Those elements are here with their data type and no content."
        );
    }

    /**
     * Renders the instance as the pdf Altinn would produce.
     *
     * The one read still guarded by hand, because what it produces is not an answer in the cache
     * but a blob url held open in a window. The instance it was asked for is named before the
     * request so a render that lands after the selection moved does not open as though it were the
     * instance now on screen.
     *
     * The fingerprint is taken with it for the same reason: what the pdf describes is the instance
     * as it was when the render was asked for, not as it is when the bytes arrive.
     */
    const renderPdf = useMutation({
        mutationFn: async (asked: { requested: string; fingerprint: string | null; target: PdfTargetOption; language: RequestLanguage }) => {
            const result = await api.previewPdf({
                tokenId: activeTokenId ?? "",
                org,
                app,
                instanceOwnerPartyId,
                instanceGuid: asked.requested,
                taskId: asked.target.taskId,
                dataElementId: asked.target.dataElementId,
                language: asked.language
            });
            appendLog(logFromPdf(result, result.size, { label: asked.target.label, language: asked.language }));
            return { result, asked };
        },
        onSuccess: ({ result, asked }) => {
            if (shownInstance.current !== asked.requested) return;
            if (!result.ok || !result.content) {
                // A failed render must not leave the previous pdf on screen looking current.
                clearPdf();
                return;
            }
            const bytes = bytesFromBase64(result.content);
            showPdf({
                url: URL.createObjectURL(new Blob([bytes], { type: "application/pdf" })),
                size: result.size,
                at: new Date().toLocaleTimeString("nb"),
                fingerprint: asked.fingerprint,
                held: { key: pdfTargetKey(asked.target, asked.language), label: asked.target.label, language: asked.language }
            });
        }
    });

    const advance = useMutation({
        /*
         * `before` is the list the move started from, taken when the button was pressed: comparing
         * the read afterwards against it is how the panel can say what the move did.
         */
        mutationFn: async ({
            language: asked,
            before
        }: {
            language: RequestLanguage;
            before: { dataElements: DataElementSummary[]; process: ProcessSummary | null };
        }) => {
            const params = { tokenId: activeTokenId ?? "", org, app, instanceOwnerPartyId, instanceGuid };
            // The task the instance is in, which is what names the action. Already read, so this
            // costs no extra request.
            const from = instanceProcess?.taskType ?? null;
            const result = await api.advanceProcess({ ...params, taskType: from, language: asked });

            // Read the instance afterwards, because advancing can change more than the task: the
            // app may add data elements on the way out of one, a generated pdf among them, and the
            // panels below are showing the list from before the move. A failed read must not turn
            // a successful advance into a failure, so it degrades to null with its step in the log.
            let read: ReadInstanceResult | null = null;
            if (result.ok) {
                try {
                    read = await api.getInstance(params);
                } catch {
                    /* the advance still stands */
                }
            }
            appendLog(logFromAdvance(result, read, from));

            // Named before the move, so the answer lands on the instance that was advanced rather
            // than on whichever is selected when it comes back.
            return {
                result,
                read,
                before,
                guid: params.instanceGuid,
                key: queryKeys.instance(params.tokenId, org, app, instanceOwnerPartyId, instanceGuid),
                listings: queryKeys.allInstances(params.tokenId, org, app)
            };
        },
        // A move that fails says nothing about the data elements, so the last one's outcome goes rather than looking like this one's.
        onMutate: () => setAdvanceOutcome(null),
        onSuccess: ({ result, read, before, guid, key, listings }) => {
            if (result.ok && read?.ok) setAdvanceOutcome(buildOutcome(guid, before, read));
            // A move out of the last task ends the instance, which takes it off the active list.
            if (result.ok) void queryClient.invalidateQueries({ queryKey: listings });
            /*
             * Nothing here has to preserve which data element was selected: that is a preference
             * read against the list, so one that survived the move stays and one that did not falls
             * back to the first.
             *
             * The read is the later answer, so it wins. Without one, the advance's own response
             * still carries the process it landed in, and a refused move leaves the task the
             * instance is still in on screen rather than blanking it.
             */
            queryClient.setQueryData<InstanceAnswer>(key, (current) => {
                if (read?.ok) return { read, validated: current?.validated ?? null };
                const moved = result.ok ? result.process : null;
                if (!moved || !current) return current;
                return { ...current, read: { ...current.read, process: moved } };
            });
        }
    });

    /**
     * A Post run moved the process, so what the move did is the outcome to show, and why the button's
     * own last move was refused is no longer the answer. A move still on its way keeps its spinner.
     */
    const advancedByPost = (outcome: AdvanceOutcome) => {
        setAdvanceOutcome(outcome);
        if (!advance.isPending) advance.reset();
    };

    // Panels you cannot use yet are left out rather than shown dead.
    /*
     * What the rail says about the payload and the prevalidation, which the payload panel also
     * shows in full. Reading it twice costs nothing: the report lives in the cache and the request
     * it is compared against is a memo of the payload.
     */
    const prevalidation = usePrevalidation(dataElements);
    const payloadSummary = {
        elements: dataElements.length,
        ready: dataElements.length > 0 && dataElements.every((element) => element.dataType && element.content.trim())
    };

    /**
     * What the service last said, or null when it is switched off.
     *
     * Built once and handed to both the rail and the post panel, which want the same fact for
     * different reasons: one says where you are, the other says what you are about to skip.
     */
    const prevalidationSummary: PrevalidationSummary | null = prevalidation.url ? summarisePrevalidation(prevalidation.prevalidation) : null;

    // Every panel is on screen from the start, and one you cannot use yet says what it is waiting
    // for. See lib/readiness.ts.
    const waiting = readiness({
        hasToken: tokenUsable,
        org,
        app,
        party: instanceOwnerPartyId,
        instance: instanceGuid,
        dataElement: dataGuid
    });

    return (
        /*
         * Everything is inside it, because where the tool is pointed is what the whole page is
         * about. The panels that act on the target take what they act on as props; the ones that
         * only print the url they would call read it from here.
         */
        <div className="shell">
            <header className="masthead">
                <span className="masthead__mark">Altinn API tools</span>
                {/*
                 * Three states. Each was a coloured dot and nothing else, which made the masthead a
                 * row of three greens or three reds you had to already know the order of. A tick or
                 * a cross says which without the colour, and each still carries the same message in
                 * words for anyone neither reaches. The region is polite: these change on their own,
                 * and they are worth hearing about.
                 */}
                <div className="masthead__meta" role="status">
                    <span className="gauge" title={appHost}>
                        <span className={`gauge__mark gauge__mark--${serverConfig ? "ok" : "bad"}`}>
                            <Icon name={serverConfig ? "check" : "cross"} />
                        </span>
                        <span className="gauge__text">{appHost.replace(/^https?:\/\//, "")}</span>
                        <span className="sr-only">{serverConfig ? " api answering" : " api not answering"}</span>
                    </span>
                    <span className="gauge gauge--whole" title={localtest?.error ?? localtest?.url}>
                        <span className={`gauge__mark gauge__mark--${localtest?.reachable ? "ok" : "bad"}`}>
                            <Icon name={localtest?.reachable ? "check" : "cross"} />
                        </span>
                        <span className="gauge__text">LocalTest</span>
                        <span className="sr-only">{localtest?.reachable ? " answering" : " not answering"}</span>
                    </span>
                    <span className="gauge">
                        <span className={`gauge__mark gauge__mark--${tokenUsable ? "ok" : "bad"}`}>
                            <Icon name={tokenUsable ? "check" : "cross"} />
                        </span>
                        <span className="gauge__text">{activeToken ? activeToken.label : "No token"}</span>
                        <span className="sr-only">{tokenUsable ? " token valid" : " no usable token"}</span>
                    </span>
                </div>
            </header>

            <div className="deck">
                {/* What the tool is working on, how far down it you are, and what is left to fill in. */}
                <Chain
                    user={activeToken && tokenUsable ? activeToken.label : null}
                    application={org && app ? `${org}/${app}` : null}
                    party={instanceOwnerPartyId || null}
                    instance={instanceGuid ? instanceGuid.slice(0, 8) : null}
                    dataElement={selectedDataType || null}
                    toCheck={toCheck}
                    payload={payloadSummary}
                    prevalidation={prevalidationSummary}
                    post={{ stored: instanceDataElements.length }}
                    pdf={pdfHeld}
                    process={instanceProcess ? { at: processLabel(instanceProcess), ended: instanceProcess.ended !== null } : null}
                />

                <div className="column">
                    {bootError ? <ErrorNotice error={bootError} /> : null}

                    {/* First, because everything below it needs a token and the chain says so. */}
                    <TokenPanel
                        id="panel-test-user"
                        serverConfig={serverConfig}
                        localtest={localtest}
                        tokens={tokens}
                        activeToken={activeToken}
                        onActivate={setPreferredTokenId}
                    />

                    <TargetPanel
                        notReady={waiting.target}
                        id="panel-target"
                        org={org}
                        app={app}
                        onOrgChange={(next) => changeTarget(next, app)}
                        onAppChange={(next) => changeTarget(org, next)}
                        instanceOwnerPartyId={instanceOwnerPartyId}
                        onPartyChange={changeParty}
                        catalogue={catalogue}
                        onPickCatalogueApp={(entry) => {
                            changeTarget(entry.org, entry.app);
                            // Point the first element at this app's form data type unless the operator
                            // has already put something there.
                            if (dataElements.length === 1 && !dataElements[0]?.content.trim()) {
                                setDataElements([{ dataType: entry.dataType, content: "" }]);
                            }
                        }}
                        metadata={metadata}
                        parties={parties}
                        onProbe={appRead.refetch}
                        probing={appRead.probing}
                        probeError={appRead.error}
                    />

                    {/* Right under the destination, since choosing one is how you aim at it. */}
                    <InstancesPanel
                        notReady={waiting.instances}
                        id="panel-instances"
                        elementCount={dataElements.length}
                        onSelect={selectInstance}
                        onSelectTyped={selectTypedInstance}
                    />

                    <>
                        <span className="group">Post</span>

                        <PayloadPanel
                            notReady={waiting.requests}
                            dataElements={dataElements}
                            onChange={setDataElements}
                            suggestedDataTypes={suggestedDataTypes}
                            savedPayloads={savedPayloads}
                            onSavePayload={savePayload}
                            onLoadPayload={(payload) => void loadPayload(payload)}
                            onDeletePayload={(id) => setSavedPayloads(removePayload(savedPayloads, id))}
                            loadNotice={payloadLoadNotice}
                        />

                        {/*
                         * Only where a service is configured. Switched off is not a step you
                         * skipped, so there is nothing to show rather than a panel that would wait
                         * for ever. The rail leaves the step out on the same condition.
                         */}
                        {prevalidationSummary && (
                            <PrevalidationPanel
                                notReady={waiting.requests}
                                dataElements={dataElements}
                                onChange={setDataElements}
                                language={language}
                                onLanguageChange={setLanguage}
                            />
                        )}

                        <PostPanel
                            notReady={waiting.requests}
                            dataElements={dataElements}
                            advanceProcess={advanceProcess}
                            onAdvanceProcessChange={setAdvanceProcess}
                            language={language}
                            onLanguageChange={setLanguage}
                            prevalidation={prevalidationSummary}
                            onAdvanced={advancedByPost}
                        />

                        <span className="group">Inspect</span>

                        <FetchPanel
                            notReady={waiting.requests}
                            id="panel-data-element"
                            dataGuid={dataGuid}
                            onDataGuidChange={changeDataGuid}
                            advanceOutcome={shownOutcome}
                            payload={dataElements}
                        />

                        {/* After the data element, since it is a different kind of action. */}
                        <PdfPanel
                            notReady={waiting.process}
                            held={pdfPreview?.held ?? null}
                            stand={pdfHeld}
                            language={language}
                            onLanguageChange={setLanguage}
                            onRender={(target) => renderPdf.mutate({ requested: instanceGuid, fingerprint: pdfFingerprint, target, language })}
                            onShow={() => setPdfOpen(true)}
                            rendering={
                                renderPdf.isPending && renderPdf.variables
                                    ? pdfTargetKey(renderPdf.variables.target, renderPdf.variables.language)
                                    : null
                            }
                            hasToken={tokenUsable}
                            error={renderPdf.error}
                        />

                        {/* Where the instance stands, once a read has said. */}
                        <ProcessPanel
                            notReady={waiting.process ?? (instanceProcess ? null : processWaitsFor(instanceRead))}
                            process={instanceProcess}
                            onAdvance={() => advance.mutate({ language, before: { dataElements: instanceDataElements, process: instanceProcess } })}
                            failure={advance.data && advance.data.guid === instanceGuid ? advanceFailure(advance.data.result) : null}
                            outcome={shownOutcome}
                            onCheck={checkAdvance}
                            language={language}
                            onLanguageChange={setLanguage}
                            busy={advance.isPending}
                            hasToken={tokenUsable}
                            error={advance.error}
                        />
                    </>
                </div>

                <div className="column column--log">
                    <ValidationPanel />
                    <RunLog />
                </div>
            </div>

            {/* Closing puts the pdf away rather than throwing it out, so Show pdf can open it again. */}
            {pdfPreview && pdfOpen && <PdfModal preview={pdfPreview} onClose={() => setPdfOpen(false)} />}
        </div>
    );
}
