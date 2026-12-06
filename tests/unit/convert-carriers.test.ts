/**
 * Markdown Zotero cannot hold, kept as syntax: a fence's info string
 * (features/code-block.ts), frontmatter (features/frontmatter.ts) and
 * Tasks-plugin statuses (features/task-list.ts). The syntax matrix
 * (obsidian-syntax.test.ts) covers the round trips; this file pins the
 * stored HTML and the source-note context, which the matrix does not run.
 */
import { describe, expect, test } from "vitest";
import { ConvertService } from "worker/services/convert";
import { readCarriedFence } from "worker/convert/features/code-block";
import { liftFrontmatter } from "worker/convert/features/frontmatter";

const convert = new ConvertService();

describe("fence info string", () => {
    test("is stored inside the code block, as the fence lines", async () => {
        const html = await convert.md2html("```mermaid\ngraph TD\nA --> B\n```");
        expect(html).toBe("<pre>```mermaid\ngraph TD\nA --> B\n```</pre>");
    });

    test("a fence without one stays a bare code block", async () => {
        const html = await convert.md2html("```\nplain\n```");
        expect(html).toBe("<pre>plain</pre>");
    });

    test("comes back as the fence it was", async () => {
        const md = await convert.html2md("<pre>```mermaid\ngraph TD\n```</pre>");
        expect(md.trim()).toBe("```mermaid\ngraph TD\n```");
    });

    test("only the exact carrier is read as a fence", () => {
        expect(readCarriedFence("```py\nx\n```")).toEqual({ lang: "py", meta: null, value: "x" });
        expect(readCarriedFence('```py title="a"\nx\n```')).toEqual({ lang: "py", meta: 'title="a"', value: "x" });
        expect(readCarriedFence("```py\n```")).toEqual({ lang: "py", meta: null, value: "" });
        // No info string: a fence documented inside a code block.
        expect(readCarriedFence("```\nx\n```")).toBeNull();
        // Wider than its content needs, or closed by another fence.
        expect(readCarriedFence("````py\nx\n````")).toBeNull();
        expect(readCarriedFence("```py\nx\n````")).toBeNull();
        // Content with a run as long as the fence would close it early.
        expect(readCarriedFence("```py\na ``` b\n```")).toBeNull();
    });
});

describe("frontmatter", () => {
    const NOTE = "---\ntags: [a, b]\n---\n\nBody.";

    test("is lifted only at offset 0", () => {
        expect(liftFrontmatter(NOTE)).toEqual({ yaml: "tags: [a, b]", rest: "\nBody." });
        expect(liftFrontmatter("Intro\n---\na: b\n---").yaml).toBeNull();
        expect(liftFrontmatter("---\nnever closed").yaml).toBeNull();
    });

    test("in the note editor: stored as the first code block, read back", async () => {
        const html = await convert.md2html(NOTE, { frontmatter: true });
        expect(html).toBe("<pre>---\ntags: [a, b]\n---</pre>\n<p>Body.</p>");
        const md = await convert.html2md(html, { frontmatter: true });
        expect(md.trim()).toBe(NOTE);
    });

    test("with the meta line before it", async () => {
        const meta = '<!-- ZF_NOTE_META data-schema-version="9" -->\n';
        const html = await convert.md2html(meta + NOTE, { frontmatter: true });
        expect(html).toBe('<div data-schema-version="9"><pre>---\ntags: [a, b]\n---</pre>\n<p>Body.</p></div>');
    });

    test("in a source note: the lines are a rule, as before", async () => {
        const html = await convert.md2html(NOTE);
        expect(html).not.toContain("<pre>");
        expect(html).toContain("<hr>");
    });

    test("in a source note: the carrier stays a code block both ways", async () => {
        const stored = "<pre>---\ntags: [a, b]\n---</pre><p>Body.</p>";
        const md = await convert.html2md(stored);
        expect(md).toContain("```\n---\ntags: [a, b]\n---\n```");
        const back = await convert.md2html(md);
        expect(back).toContain("<pre>---\ntags: [a, b]\n---</pre>");
    });
});

describe("task statuses", () => {
    test("a Tasks-plugin status comes back unescaped", async () => {
        const md = await convert.html2md("<ul><li><p>[/] doing</p></li><li><p>[-] dropped</p></li></ul>");
        expect(md).toContain("[/] doing");
        expect(md).toContain("[-] dropped");
        expect(md).not.toContain("\\[");
    });

    test("only at the head of a list item", async () => {
        const md = await convert.html2md("<p>[/] not a list</p><ul><li><p>a [/] b</p></li></ul>");
        expect(md).toContain("\\[/] not a list");
        expect(md).toContain("a \\[/] b");
    });
});
