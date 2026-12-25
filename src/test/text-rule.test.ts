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
    ["a question asked by a helper", 'askFirst({ title: t("sure"), description: "It ends." }, end)'],
    ["a message that waits for a promise", 'toast.promise(saved, { loading: t("saving"), error: "Failed" })'],
    ["a message made from an answer", 'toast.promise(saved, { success: () => "Saved" })'],
    ["a toast's action", 'toast.error(t("failed"), { action: { label: "Undo", onClick } })'],
    ["an error kept in state", 'setError("The link has expired")'],
    ["an error's own words", "<p>{query.error.message}</p>"],
    ["an optional error's words", "<p>{busy ? null : query.error?.message}</p>"],
    ["an error's words in a template", "<p>{`${error.message}`}</p>"],
    ["an error's words in an attribute", "<Field error={error.message} />"],
    ["a deep choice", '<p>{a ? t("a") : b ? t("b") : c ? t("c") : d ? t("d") : "Else"}</p>'],
    ["a constant literal", '<p>{"Hi" as const}</p>'],
    ["a unit", "<p>{n} kg</p>"],
    ["text in a fragment", "<>Save</>"],
    ["the answer no to a question", 'confirm({ title: t("sure"), cancelLabel: "Keep" })'],
    ["an error's words, taken out", "{ const { message } = error; toast.error(message); }"],
    ["an error's words, renamed", "{ const { message: words } = query.error; return <p>{words}</p>; }"],
    ["the words of an error by a short name", "toast.error(err.message)"],
    ["a cause's words", "{ const { message: words } = cause; return <p>{words}</p>; }"],
    ["a caught error's words", "{ try { save(); } catch ({ message }) { toast.error(message); } }"],
    ["the words taken out of an err", "{ const { message } = err; return <p>{message}</p>; }"],
    ["the words taken out of a cause", "{ const { message } = error.cause; return <p>{message}</p>; }"],
    ["the words of a refused promise", "save().catch(({ message }) => toast.error(message))"],
    ["the words given to a handler", "useSave({ onError: ({ message }) => toast.error(message) })"],
  ])("refuses %s", async (_name, code) => {
    expect(await refused(`export const x = () => ${code};`)).toBe(1);
  });

  it.each([
    "title", "alt", "aria-description", "aria-valuetext", "aria-roledescription",
    "heading", "subtitle", "description", "label", "tooltip", "hint", "helperText",
    "message", "error", "emptyText", "confirmLabel", "cancelLabel", "submitLabel", "children",
  ])("refuses text in the %s of a component", async (name) => {
    expect(await refused(`export const x = () => <Card ${name}="Clients" />;`)).toBe(1);
    expect(await refused(`export const x = () => <Card ${name}={open ? "Clients" : t("none")} />;`)).toBe(1);
  });

  it.each([
    "src/hooks/use-planted.ts",
    "src/components/coach/use-planted.ts",
    "src/pages/planted.ts",
  ])("covers %s", async (filePath) => {
    expect(await refused('toast.error("Failed");', filePath)).toBe(1);
  });

  it.each([
    '<p className="flex">{t("save")} · {n}+</p>',
    '<p>{status === "Active" && <b className="text-xs">{n}</b>}</p>',
    '<b data-state={open ? "open" : "closed"} aria-label={t("open")} />',
    'toast.error(t("failed"), { id: "failure" })',
    '<p>{tFailure(view.message)} {t(open ? "close" : "open")} {t(`day.${day}`)}</p>',
    "<style>{`.a { color: red }`}</style>",
    '<img alt="" />',
    "<p>{a}&nbsp;{b}</p>",
    'setError("offline")',
    "{ const { message } = view; return <p>{tFailure(message)}</p>; }",
    'askFirst({ title: t("sure"), description: t("ends") }, end)',
  ])("accepts %s", async (code) => {
    expect(await refused(`export const x = () => ${code};`)).toBe(0);
  });

  it.each([
    "src/pages/planted.test.tsx",
    "src/components/planted.test.ts",
    "src/pages/progress.tsx",
    "src/components/progress/planted.tsx",
  ])("leaves %s alone", async (filePath) => {
    expect(await refused("export const x = () => <p>Save</p>;", filePath)).toBe(0);
  });
});
