/**
 * ZotFlow Evo: `ZU.xpath()` / `ZU.xpathText()` (zotero/utilities,
 * utilities.js, AGPL-3.0) for the XPath the ported translators use, on DOM
 * Level 2 nodes only (so a test's xmldom works as Obsidian's DOMParser does):
 * paths of element steps from the context (`a/b`), from the root (`/a`,
 * `//a`), `.`, attributes (`@x`, `./@x`), a position (`a[1]`), an attribute
 * test (`a[@x="v"]`) and unions (`a | b`, in document order). Names match by
 * local name. No I/O here.
 */

/** What a string of XML becomes (`new DOMParser().parseFromString(s, "application/xml")`). */
export type XmlParser = (text: string) => Document;

export const browserXmlParser: XmlParser = (text) =>
    new DOMParser().parseFromString(text, "application/xml");

const ELEMENT = 1;
const ATTRIBUTE = 2;

function nameOf(node: Node): string {
    return (node as Element).localName || node.nodeName;
}

function childElements(node: Node): Element[] {
    const out: Element[] = [];
    const kids = node.childNodes;
    for (let i = 0; i < kids.length; i++) {
        const kid = kids[i];
        if (kid && kid.nodeType === ELEMENT) out.push(kid as Element);
    }
    return out;
}

function descendantsOrSelf(node: Node, out: Node[] = []): Node[] {
    out.push(node);
    for (const kid of childElements(node)) descendantsOrSelf(kid, out);
    return out;
}

function documentOf(node: Node): Node {
    return node.ownerDocument ?? node;
}

interface Step {
    /** "" for `.`. */
    name: string;
    attribute: boolean;
    descendant: boolean;
    position?: number;
    attrTest?: { name: string; value: string };
}

function parseSteps(path: string): { absolute: boolean; steps: Step[] } {
    let rest = path.trim();
    let absolute = false;
    let nextDescendant = false;
    if (rest.startsWith("//")) {
        absolute = true;
        nextDescendant = true;
        rest = rest.slice(2);
    } else if (rest.startsWith("/")) {
        absolute = true;
        rest = rest.slice(1);
    }
    const steps: Step[] = [];
    for (const raw of rest.split("/")) {
        if (raw === "") {
            // `a//b`
            nextDescendant = true;
            continue;
        }
        const m = /^(@?)([\w.\-:]+|\.)((?:\[[^\]]*\])*)$/.exec(raw.trim());
        if (!m) throw new Error(`xpath: unsupported step "${raw}" in "${path}"`);
        const step: Step = {
            name: m[2] === "." ? "" : (m[2] ?? ""),
            attribute: m[1] === "@",
            descendant: nextDescendant,
        };
        nextDescendant = false;
        for (const pred of (m[3] ?? "").match(/\[[^\]]*\]/g) ?? []) {
            const inner = pred.slice(1, -1).trim();
            const pos = /^\d+$/.exec(inner);
            const attr = /^@([\w\-:]+)\s*=\s*["']([^"']*)["']$/.exec(inner);
            if (pos) step.position = Number(inner);
            else if (attr) step.attrTest = { name: attr[1] ?? "", value: attr[2] ?? "" };
            else throw new Error(`xpath: unsupported predicate "${pred}"`);
        }
        steps.push(step);
    }
    return { absolute, steps };
}

function applyStep(contexts: Node[], step: Step): Node[] {
    const out: Node[] = [];
    for (const ctx of contexts) {
        if (step.attribute) {
            const el = ctx as Element;
            if (ctx.nodeType !== ELEMENT) continue;
            const attr = el.getAttributeNode(step.name);
            if (attr) out.push(attr);
            continue;
        }
        if (step.name === "") {
            out.push(ctx);
            continue;
        }
        const pool = step.descendant
            ? descendantsOrSelf(ctx).slice(1).filter((n) => n.nodeType === ELEMENT)
            : childElements(ctx);
        let matched = pool.filter((n) => nameOf(n) === step.name);
        if (step.attrTest) {
            const { name, value } = step.attrTest;
            matched = matched.filter((n) => (n as Element).getAttribute(name) === value);
        }
        if (step.position !== undefined) {
            const one = matched[step.position - 1];
            matched = one ? [one] : [];
        }
        out.push(...matched);
    }
    return out;
}

function evaluatePath(context: Node, path: string): Node[] {
    const { absolute, steps } = parseSteps(path);
    let nodes: Node[] = [absolute ? documentOf(context) : context];
    for (const step of steps) nodes = applyStep(nodes, step);
    return nodes;
}

/** `ZU.xpath(nodes, expr)`: the matching nodes of each context node, in document order. */
export function xpath(contexts: Node | Node[] | null | undefined, expr: string): Node[] {
    const list = !contexts ? [] : Array.isArray(contexts) ? contexts : [contexts];
    const paths = expr.split("|");
    const results: Node[] = [];
    for (const context of list) {
        if (paths.length === 1) {
            results.push(...evaluatePath(context, expr));
            continue;
        }
        const found = new Set<Node>();
        for (const p of paths) for (const n of evaluatePath(context, p)) found.add(n);
        // A union is in document order.
        const order = descendantsOrSelf(documentOf(context));
        results.push(...order.filter((n) => found.has(n)));
    }
    return results;
}

/** `ZU.xpathText()`: the text of the matching nodes joined with ", ", or null when none. */
export function xpathText(
    contexts: Node | Node[] | null | undefined,
    expr: string,
    delimiter = ", ",
): string | null {
    const nodes = xpath(contexts, expr);
    if (!nodes.length) return null;
    return nodes
        .map((n) => (n.nodeType === ATTRIBUTE ? (n as Attr).value : (n.textContent ?? "")))
        .join(delimiter);
}

/** An element's `innerHTML` in an XML document: its children serialized. */
export function innerXml(node: Node): string {
    const serializer = new XMLSerializer();
    let out = "";
    const kids = node.childNodes;
    for (let i = 0; i < kids.length; i++) {
        const kid = kids[i];
        if (kid) out += serializer.serializeToString(kid);
    }
    return out;
}
