# Translate in the browser only

The app will be translated with `use-intl`, in the browser, without a language in the address. The service worker stores one document and shows it for every address and every user, so that document cannot carry a language. The root layout also renders on the server, and it will therefore hold only the brand and a spinner. Everything with translated text renders inside `ClientOnly`, where the first render can read this device's storage.

`users.locale` holds the language that the user picked, and null means "follow the device". A device never reports its own language there, so an account that never picked follows each device it is used on. Storage keeps a copy of the account's language for a start without a connection. The app replaces that copy whenever the server answers and removes it when the server says null, so the next account on a shared device does not inherit a language.

Both message files ship with the scripts. That costs every user the size of the language they do not use, and in return the app opens offline in either language and switches without a request. Server rendering in the right language was rejected because an offline start could not have it, and a language in the address was rejected because it would give each page two addresses for an app that no search engine needs to read.

A lint rule refuses text that stands in the code. It cannot see text that reaches the page through a constant, a list of tabs, a status map or a raw value of the database.
So every screen also has a render test in which `untranslatedText` (`src/test/locale.tsx`) finds nothing.
