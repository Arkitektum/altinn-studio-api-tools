import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { config } from "./config.js";
import { HttpError } from "./httpError.js";
import { appCatalogue } from "./appCatalogue.js";
import {
    fetchTestmotorApps,
    fetchTestmotorFormXml,
    fetchTestmotorSubformXml,
    testmotorAppId,
    testmotorConfigured,
    type TestmotorApp,
    type TestmotorXmlFile
} from "./testmotorClient.js";

export type ExampleKind = "form" | "subform" | "attachment";

/**
 * Directory name on disk for each kind. Subforms come from the testmotor rather than from disk, but the kind is
 * listed so a request naming it is told that rather than refused.
 */
const KIND_DIRS: Record<ExampleKind, string> = {
    form: "forms",
    subform: "subforms",
    attachment: "attachments"
};

export type ExampleEncoding = "utf8" | "base64";

interface FormatInfo {
    /**
     * Content types this file can be posted as. The first is the canonical one. Aliases matter
     * because apps declare whichever spelling they prefer, such as text/xml over application/xml.
     */
    contentTypes: string[];
    encoding: ExampleEncoding;
}

/**
 * How each example file extension is posted. Binary formats travel as base64 and are decoded
 * again before the request goes to Altinn. Dropping a new file into the examples directory is
 * enough to offer it, as long as its extension is listed here.
 */
const FORMATS: Record<string, FormatInfo> = {
    // Text formats
    xml: { contentTypes: ["application/xml", "text/xml"], encoding: "utf8" },
    json: { contentTypes: ["application/json", "text/json"], encoding: "utf8" },
    txt: { contentTypes: ["text/plain"], encoding: "utf8" },
    csv: { contentTypes: ["text/csv", "application/csv"], encoding: "utf8" },
    html: { contentTypes: ["text/html"], encoding: "utf8" },
    md: { contentTypes: ["text/markdown"], encoding: "utf8" },
    svg: { contentTypes: ["image/svg+xml"], encoding: "utf8" },

    // Geodata. Registered under their own content types rather than as plain xml or json, so a
    // large GML does not become the default for every xml attachment.
    gml: { contentTypes: ["application/gml+xml"], encoding: "utf8" },
    geojson: {
        contentTypes: ["application/geo+json", "application/vnd.geo+json"],
        encoding: "utf8"
    },
    rtf: { contentTypes: ["application/rtf", "text/rtf"], encoding: "utf8" },

    // Documents
    pdf: { contentTypes: ["application/pdf"], encoding: "base64" },
    docx: {
        contentTypes: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
        encoding: "base64"
    },
    xlsx: {
        contentTypes: ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
        encoding: "base64"
    },
    odt: { contentTypes: ["application/vnd.oasis.opendocument.text"], encoding: "base64" },
    ods: { contentTypes: ["application/vnd.oasis.opendocument.spreadsheet"], encoding: "base64" },

    // Images
    png: { contentTypes: ["image/png"], encoding: "base64" },
    jpg: { contentTypes: ["image/jpeg"], encoding: "base64" },
    jpeg: { contentTypes: ["image/jpeg"], encoding: "base64" },
    gif: { contentTypes: ["image/gif"], encoding: "base64" },
    bmp: { contentTypes: ["image/bmp", "image/x-ms-bmp"], encoding: "base64" },
    webp: { contentTypes: ["image/webp"], encoding: "base64" },
    tif: { contentTypes: ["image/tiff"], encoding: "base64" },
    tiff: { contentTypes: ["image/tiff"], encoding: "base64" },

    // Catch-alls
    zip: { contentTypes: ["application/zip", "application/x-zip-compressed"], encoding: "base64" },
    bin: { contentTypes: ["application/octet-stream"], encoding: "base64" }
};

export interface ExampleFile {
    name: string;
    /** "01_Maksimumsversjon.xml" reads as "Maksimumsversjon". */
    label: string;
    sizeBytes: number;
    contentType: string;
    encoding: ExampleEncoding;
}

export interface ExampleGroup {
    kind: ExampleKind;
    /** Data type id for forms and subforms. Content type for attachments. */
    key: string;
    files: ExampleFile[];
}

function formatOf(fileName: string): FormatInfo | null {
    const extension = fileName.toLowerCase().split(".").pop();
    return extension ? (FORMATS[extension] ?? null) : null;
}

/** Strips the numeric ordering prefix and the extension, keeping the whole stem otherwise. */
function toLabel(fileName: string): string {
    return fileName
        .replace(/\.[^.]+$/, "")
        .replace(/^\d+[_-]\s*/, "")
        .trim();
}

async function describe(dir: string, fileName: string): Promise<ExampleFile | null> {
    const format = formatOf(fileName);
    if (!format) return null;
    const info = await stat(path.join(dir, fileName));
    return {
        name: fileName,
        label: toLabel(fileName),
        sizeBytes: info.size,
        contentType: format.contentTypes[0] ?? "application/octet-stream",
        encoding: format.encoding
    };
}

async function listFiles(dir: string): Promise<ExampleFile[]> {
    let entries;
    try {
        entries = await readdir(dir, { withFileTypes: true });
    } catch {
        return [];
    }
    const files = await Promise.all(entries.filter((entry) => entry.isFile()).map((entry) => describe(dir, entry.name)));
    return files.filter((file): file is ExampleFile => file !== null).sort((a, b) => a.name.localeCompare(b.name, "nb"));
}

/** The forms still on disk are one group per data type, taken from the directory name. */
async function readFormGroups(): Promise<ExampleGroup[]> {
    const kind = "form";
    const root = path.join(config.exampleDataDir, KIND_DIRS[kind]);
    let dataTypeDirs: string[];
    try {
        const entries = await readdir(root, { withFileTypes: true });
        dataTypeDirs = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
    } catch {
        return [];
    }

    const groups = await Promise.all(
        dataTypeDirs.map(async (key): Promise<ExampleGroup> => ({
            kind,
            key,
            files: await listFiles(path.join(root, key))
        }))
    );
    return groups.filter((group) => group.files.length > 0).sort((a, b) => a.key.localeCompare(b.key, "nb"));
}

/**
 * Attachments live in one flat directory and are grouped by the content type their extension
 * implies, because that is what a data type's allowedContentTypes can be matched against.
 */
async function readAttachmentGroups(): Promise<ExampleGroup[]> {
    const files = await listFiles(path.join(config.exampleDataDir, KIND_DIRS.attachment));
    const byContentType = new Map<string, ExampleFile[]>();
    for (const file of files) {
        // One file lands in a group per content type it can be posted as, so an app that declares
        // text/xml is served by the same dummy as one that declares application/xml.
        for (const contentType of formatOf(file.name)?.contentTypes ?? []) {
            const entry: ExampleFile = { ...file, contentType };
            const bucket = byContentType.get(contentType);
            if (bucket) bucket.push(entry);
            else byContentType.set(contentType, [entry]);
        }
    }
    return [...byContentType.entries()]
        .map(([key, groupFiles]): ExampleGroup => ({ kind: "attachment", key, files: groupFiles }))
        .sort((a, b) => a.key.localeCompare(b.key));
}

/**
 * A main form or subform example as the testmotor answers it, described the way a file on disk would be.
 *
 * The stem arrives without its extension, so the `.xml` is put back: the name is what gets asked
 * for again, and everything downstream reads the content type off the extension.
 */
function describeRemote(file: TestmotorXmlFile): ExampleFile {
    return {
        name: `${file.name}.xml`,
        label: file.name,
        sizeBytes: Buffer.byteLength(file.contents, "utf8"),
        contentType: "application/xml",
        encoding: "utf8"
    };
}

/** The testmotor's own entry for an app, which says the data type its main form is filed under and whether it has Nynorsk examples, or null if it does not hold the app. `appId` is `{org}/{app}`. */
async function remoteFormApp(appId: string): Promise<TestmotorApp | null> {
    if (!appId || !testmotorConfigured()) return null;
    const apps = await fetchTestmotorApps();
    return apps.find((entry) => entry.appId === appId) ?? null;
}

/**
 * An app's Nynorsk main form examples, for an app the testmotor says has them, and none for any other.
 *
 * They are offered next to the Bokmål ones, under the names the testmotor gives them (`Standard_nn`), so they cannot be mistaken for each other.
 */
async function fetchNynorskFormXml(app: TestmotorApp): Promise<TestmotorXmlFile[]> {
    return app.supportsNynorsk ? fetchTestmotorFormXml(app.appId, { lang: "nn" }) : [];
}

/** Whether the testmotor holds an app at all, which decides whether there is anything to ask it for. `appId` is `{org}/{app}`. */
async function testmotorHolds(appId: string): Promise<boolean> {
    return (await fetchTestmotorApps()).some((entry) => entry.appId === appId);
}

/** Every subform data type the catalogue declares, once each, in catalogue order. */
function catalogueSubformDataTypes(): string[] {
    return [...new Set(appCatalogue.flatMap((entry) => entry.subForms.map((subForm) => subForm.dataType)))];
}

/**
 * The app a subform's examples are read through for the selected app.
 *
 * The testmotor files subform examples per app, and the same subform can hold different files under different apps, so the selected app's own files are the right ones when it declares the subform. Any other app, a subform app opened on its own or one the catalogue does not name, gets the files of the first catalogue app that declares it, so every subform still has examples whatever is selected.
 *
 * @param appId - The selected app as `{org}/{app}`, possibly empty.
 * @param dataType - The subform's data type.
 * @returns The app to ask, as `{org}/{app}`, or null when no catalogue app declares the data type.
 */
function subformSourceApp(appId: string, dataType: string): string | null {
    const declares = (entry: (typeof appCatalogue)[number]) => entry.subForms.some((subForm) => subForm.dataType === dataType);
    const idOf = (entry: (typeof appCatalogue)[number]) => testmotorAppId(entry.org, entry.app);
    if (appCatalogue.some((entry) => idOf(entry) === appId && declares(entry))) return appId;
    const first = appCatalogue.find(declares);
    return first ? idOf(first) : null;
}

/**
 * The subform groups for the selected app, one per data type the catalogue declares, and why any could not be had.
 *
 * Each is asked for separately, so one that fails costs that subform rather than the rest.
 */
async function readRemoteSubformGroups(appId: string): Promise<{ groups: ExampleGroup[]; errors: Record<string, string> }> {
    const errors: Record<string, string> = {};
    const groups = await Promise.all(
        catalogueSubformDataTypes().map(async (dataType): Promise<ExampleGroup | null> => {
            const source = subformSourceApp(appId, dataType);
            try {
                if (!source || !(await testmotorHolds(source))) return null;
                const files = (await fetchTestmotorSubformXml(source, dataType)).map(describeRemote);
                return files.length > 0 ? { kind: "subform", key: dataType, files } : null;
            } catch (error) {
                errors[dataType] = error instanceof Error ? error.message : String(error);
                return null;
            }
        })
    );
    return {
        groups: groups.filter((group): group is ExampleGroup => group !== null).sort((a, b) => a.key.localeCompare(b.key, "nb")),
        errors
    };
}

/** Where the testmotor examples came from, so a page that got none can say why. */
export interface RemoteFormSource {
    url: string;
    /** The app they were asked for, as `{org}/{app}`. Main form examples are only main form examples of something. */
    app: string;
    /**
     * Null when every fetch worked, including when the testmotor simply does not hold this app. Otherwise every reason
     * that came back, the main form's and the subforms', so a data element left without examples can say why.
     */
    error: string | null;
    /**
     * The same reasons, each under the data type it cost, so a data element is only told about a failure that is its own. An attachment with no dummy for its content type has no reason here, since nothing failed.
     */
    errors: Record<string, string>;
}

export interface ExampleCatalogue {
    /** Where the examples that are still on disk are read from. */
    dir: string;
    groups: ExampleGroup[];
    /** Null when no app is selected (org and app both), or when the testmotor is switched off. */
    remote: RemoteFormSource | null;
}

/**
 * Every example on offer for one app.
 *
 * The attachment dummies come off disk, and so does the one form the testmotor does not hold. The
 * main form and the subforms come from the testmotor, which is why this takes an app at all: the
 * testmotor is keyed by app id, `{org}/{app}` as in Altinn, and it has to be. The org is part of it
 * since dibk/et-v4 and hb/et-v4 are different apps, and the data type alone is not enough either,
 * since fa-v3 and fa-v5 are both filed under the
 * data type FA and hold different data, and the same subform holds different files under disp-v1
 * and fts-v1. An app the testmotor does not hold contributes no main form group, and gets each
 * subform as the first catalogue app declaring it holds it.
 *
 * A testmotor that cannot be reached is reported rather than thrown. The attachment dummies are
 * still worth having, and the page can say what happened to the rest.
 */
export async function listExamples(org = "", app = ""): Promise<ExampleCatalogue> {
    const [forms, attachments] = await Promise.all([readFormGroups(), readAttachmentGroups()]);
    const appId = testmotorAppId(org, app);

    if (!appId || !testmotorConfigured()) {
        return { dir: config.exampleDataDir, groups: [...forms, ...attachments], remote: null };
    }

    const mainFormErrors: Record<string, string> = {};
    const mainForm = (async (): Promise<ExampleGroup | null> => {
        let dataType: string | null = null;
        try {
            const held = await remoteFormApp(appId);
            if (!held) return null;
            const key = held.mainFormId;
            dataType = key;
            // The Nynorsk ones follow the Bokmål ones. Failing to read them costs only them, and the reason is kept under the data type all the same, for the page to say if it ever has nothing else to show.
            const [bokmaal, nynorsk] = await Promise.all([
                fetchTestmotorFormXml(appId),
                fetchNynorskFormXml(held).catch((error: unknown) => {
                    mainFormErrors[key] = `The Nynorsk examples could not be read: ${error instanceof Error ? error.message : String(error)}`;
                    return [];
                })
            ]);
            const files = [...bokmaal, ...nynorsk].map(describeRemote);
            return files.length > 0 ? { kind: "form", key, files } : null;
        } catch (error) {
            // When the testmotor's own list is what failed, it never said which data type the app's main form is, so the catalogue's is used.
            const key = dataType ?? appCatalogue.find((entry) => entry.org === org && entry.app === app)?.dataType;
            if (key) mainFormErrors[key] = error instanceof Error ? error.message : String(error);
            return null;
        }
    })();
    const [group, subforms] = await Promise.all([mainForm, readRemoteSubformGroups(appId)]);

    const errors = { ...subforms.errors, ...mainFormErrors };
    // The main form's reason first, since it is the one most elements are waiting on. A reason the subforms share with
    // it, which is what a testmotor that cannot be reached at all gives, is said once.
    const reasons = [...new Set([...Object.values(mainFormErrors), ...Object.values(subforms.errors)])];
    const remote: RemoteFormSource = { url: config.testmotorUrl, app: appId, error: reasons.length > 0 ? reasons.join(" ") : null, errors };
    const groups = [...(group ? [group] : []), ...forms, ...subforms.groups, ...attachments];
    return { dir: config.exampleDataDir, groups, remote };
}

export interface ExampleContent {
    name: string;
    content: string;
    encoding: ExampleEncoding;
    contentType: string;
    sizeBytes: number;
}

/**
 * Resolve an example file, refusing anything that escapes the example root. The group and file
 * name arrive from the client, so `..` and absolute paths have to be rejected rather than merely
 * discouraged.
 *
 * `group` is the data type directory for forms and subforms. Attachments are flat, so for them
 * it is not part of the path at all, and instead names the content type to post the file as.
 *
 * `org` and `app` are what decide whether a form example is the testmotor's or the disk's. When the
 * testmotor holds the app, it is the only source asked: the disk copies of those forms were
 * removed, and falling back to one that is not there would only turn a clear error into a 404.
 *
 * A subform example always comes from the testmotor, read through the same app listExamples
 * offered it from: the selected app when it declares the subform, otherwise the first catalogue
 * app that does.
 */
export async function readExample(kind: ExampleKind, group: string, fileName: string, org = "", app = ""): Promise<ExampleContent> {
    if (!(kind in KIND_DIRS)) {
        throw new HttpError(400, `Unknown example kind "${kind}".`);
    }
    const format = formatOf(fileName);
    if (!format) {
        throw new HttpError(400, `Cannot read "${fileName}". Known example formats: ${Object.keys(FORMATS).join(", ")}.`);
    }

    const appId = testmotorAppId(org, app);
    if (kind === "form" && appId && testmotorConfigured()) {
        let file: TestmotorXmlFile | undefined;
        let held: TestmotorApp | null = null;
        try {
            held = await remoteFormApp(appId);
            if (held) {
                const matches = (entry: TestmotorXmlFile) => `${entry.name}.xml` === fileName;
                // The Nynorsk files are only asked for when the name is not one of the Bokmål ones, so a Bokmål example does not wait on them, or fail with them.
                file = (await fetchTestmotorFormXml(appId)).find(matches) ?? (await fetchNynorskFormXml(held)).find(matches);
            }
        } catch (error) {
            throw new HttpError(
                502,
                `Could not read the examples for ${appId} from the testmotor: ${error instanceof Error ? error.message : String(error)}`
            );
        }

        if (held) {
            if (!file) {
                throw new HttpError(404, `The testmotor has no example "${fileName}" for ${appId}.`);
            }
            const described = describeRemote(file);
            return {
                name: described.name,
                content: file.contents,
                encoding: described.encoding,
                contentType: described.contentType,
                sizeBytes: described.sizeBytes
            };
        }
    }

    if (kind === "subform" && testmotorConfigured()) {
        const source = subformSourceApp(appId, group);
        if (source) {
            let files: TestmotorXmlFile[];
            try {
                files = (await testmotorHolds(source)) ? await fetchTestmotorSubformXml(source, group) : [];
            } catch (error) {
                throw new HttpError(
                    502,
                    `Could not read the ${group} examples for ${source} from the testmotor: ${error instanceof Error ? error.message : String(error)}`
                );
            }
            const file = files.find((entry) => `${entry.name}.xml` === fileName);
            if (!file) {
                throw new HttpError(404, `The testmotor has no ${group} example "${fileName}" for ${source}.`);
            }
            const described = describeRemote(file);
            return {
                name: described.name,
                content: file.contents,
                encoding: described.encoding,
                contentType: described.contentType,
                sizeBytes: described.sizeBytes
            };
        }
    }

    // Subforms come from the testmotor and nowhere else, so one it did not serve is not looked for on disk either. A
    // subforms/ folder in an example directory of someone's own would otherwise be a quiet second source.
    if (kind === "subform") {
        throw new HttpError(404, `No example "${fileName}" for the subform ${group}. Subform examples come from the testmotor.`);
    }

    const root = path.resolve(config.exampleDataDir, KIND_DIRS[kind]);
    const relative = kind === "attachment" ? fileName : path.join(group, fileName);
    const target = path.resolve(root, relative);
    if (target !== path.join(root, relative) || !target.startsWith(root + path.sep)) {
        throw new HttpError(400, "Invalid example path.");
    }

    // For attachments the group is the content type asked for. Honour it when the file supports
    // it, so an app that declares text/xml gets text/xml back rather than application/xml.
    const contentType = kind === "attachment" && format.contentTypes.includes(group) ? group : (format.contentTypes[0] ?? "application/octet-stream");

    try {
        const [buffer, info] = await Promise.all([readFile(target), stat(target)]);
        return {
            name: fileName,
            content: buffer.toString(format.encoding),
            encoding: format.encoding,
            contentType,
            sizeBytes: info.size
        };
    } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === "ENOENT" || code === "ENOTDIR") {
            throw new HttpError(404, `No example "${fileName}" for "${group || kind}".`);
        }
        throw error;
    }
}
