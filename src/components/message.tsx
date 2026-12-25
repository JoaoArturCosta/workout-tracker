import {
  useTranslations,
  type MessageKeys,
  type Messages,
  type NestedKeyOf,
  type TranslationValues,
} from "use-intl";

type MessageId = MessageKeys<Messages, NestedKeyOf<Messages>>;

function Message({ id, values }: { id: MessageId; values?: TranslationValues }) {
  return useTranslations()(id, values);
}

/**
 * A message for a toast, which outlives the render that shows it. It changes
 * with the language: a device that opens the app for the first time learns the
 * account's language only after its first failures can show.
 */
export const message = (id: MessageId, values?: TranslationValues) => (
  <Message id={id} values={values} />
);
