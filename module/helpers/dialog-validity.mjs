// Core routes a dialog button's click straight to its callback (DialogV2._onClickButton),
// so the browser never checks the form's own constraints: a required box left unticked
// closed the dialog. Passed as a prompt's `render`, this asks the form first; an invalid
// form shows the browser's message and the dialog stays open.
export function guardFormValidity(_event, dialog) {
  dialog.element.addEventListener("click", event => {
    const button = event.target.closest?.('button[data-action="ok"]');
    const form = button?.form;
    if (!form || form.checkValidity()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    form.reportValidity();
  }, { capture: true });
}
