// Finds an element that index.html is known to contain.
export function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`index.html has no #${id}`);
  return element as T;
}

// Creates an element. Text is never parsed as HTML, so user input is safe to pass.
export function create<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = "",
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.append(...children);
  return element;
}

// Runs an action and shows any error it throws at the top of the page.
export async function attempt(action: () => Promise<void>): Promise<void> {
  const errorBox = byId("error");
  errorBox.hidden = true;
  try {
    await action();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    errorBox.textContent = message.charAt(0).toUpperCase() + message.slice(1);
    errorBox.hidden = false;
    errorBox.scrollIntoView({ block: "nearest" });
  }
}

// Handles a form with `action`. The button is disabled meanwhile, so a double click
// can't submit twice.
export function onSubmit(form: HTMLFormElement, action: (data: FormData) => Promise<void>): void {
  const button = form.querySelector("button");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (button?.disabled) return;
    const data = new FormData(form);
    if (button) button.disabled = true;
    await attempt(() => action(data));
    if (button) button.disabled = false;
  });
}
