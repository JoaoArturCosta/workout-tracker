// @vitest-environment node
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const eslint = new ESLint();
/** How many texts the lint rule refuses in a file that holds this code. */
async function refused(code: string, filePath = "src/pages/planted.tsx") {
  const [result] = await eslint.lintText(code, { filePath });
  return result!.messages.filter(({ ruleId }) => ruleId === "no-restricted-syntax").length;
}

describe("the rule against text outside the messages", () => {
  it.each([
    ["text", "<p>Save</p>"],
    ["Portuguese text", "<p>é</p>"],
    ["a literal", '<p>{"Save"}</p>'],
    ["a template", "<p>{`${n} sets`}</p>"],
    ["a side of a choice", '<p>{busy ? t("saving") : "Save"}</p>'],
    ["a nested choice", '<p>{busy ? t("saving") : name ?? "Save"}</p>'],
    ["a fallback", '<p>{busy && "Saving"}</p>'],
    ["a sum", '<p>{n + " sets"}</p>'],
    ["an attribute", '<input placeholder="Name" />'],
    ["a chosen attribute", '<b aria-label={open ? "Close" : t("open")} />'],
    ["a toast", 'toast.error("Failed")'],
    ["a toast's description", 'toast.error(t("failed"), { description: "Try again" })'],
    ["the server's words", "toast.error(error.message)"],
    ["a question", 'confirm({ title: "Sure?", confirmLabel: t("yes") })'],
  ])("refuses %s", async (_name, code) => {
    expect(await refused(`export const x = () => ${code};`)).toBe(1);
  });

  it("covers the hooks", async () => {
    expect(await refused('toast.error("Failed");', "src/hooks/use-planted.ts")).toBe(1);
  });

  it.each([
    '<p className="flex">{t("save")} · {n}+</p>',
    '<p>{status === "Active" && <b className="text-xs">{n}</b>}</p>',
    '<b data-state={open ? "open" : "closed"} aria-label={t("open")} />',
    'toast.error(t("failed"), { id: "failure" })',
  ])("accepts %s", async (code) => {
    expect(await refused(`export const x = () => ${code};`)).toBe(0);
  });

  it.each([
    "src/pages/planted.test.tsx",
    "src/pages/progress.tsx",
    "src/components/templates/planted.tsx",
  ])("leaves %s alone", async (filePath) => {
    expect(await refused("export const x = () => <p>Save</p>;", filePath)).toBe(0);
  });
});
