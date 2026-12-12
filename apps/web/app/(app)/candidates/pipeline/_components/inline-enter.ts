import type { KeyboardEvent } from "react";

/**
 * Enter in an inline form's input saves that inline form only (T-2456a). The inline forms are `<div>`s inside the Add to
 * pipeline sheet's `<form>` (forms cannot nest), so without this Enter would submit the whole sheet. A textarea keeps its
 * new line, and Enter while an IME is composing a word is left alone. While `busy` (the save is running) Enter does nothing,
 * as the disabled save button.
 */
export function saveOnEnter(save: () => void, busy = false) {
  return (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    if (!(event.target instanceof HTMLInputElement)) return;
    event.preventDefault();
    if (!busy) save();
  };
}
