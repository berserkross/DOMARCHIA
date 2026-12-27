// The +/- controls select the next quarter step. Running remains a separate action.
// Keep hand-entered values (including non-quarter steps) until a control is pressed.
export function adjacentRate(value, direction, validate) {
  if (!Number.isFinite(value)) return null;
  const step = direction < 0 ? Math.ceil(value * 4) - 1 : Math.floor(value * 4) + 1;
  return validate(step / 4) ? step / 4 : null;
}

export function rateControl(row, label, input, validate, button) {
  const control = document.createElement("div");
  control.className = "rate-control";
  row.append(control);
  input.setAttribute("aria-label", "倍速");
  input.setAttribute("aria-describedby", "rate-hint");
  label.replaceChildren(input, "×");
  function step(direction, name, symbol) {
    const target = button(control, symbol, () => {
      const next = adjacentRate(input.valueAsNumber, direction, validate);
      if (next !== null) input.value = next;
      sync();
    });
    target.setAttribute("aria-label", name);
    target.title = name;
    return target;
  }
  const lower = step(-1, "降低倍速", "−");
  control.append(label);
  const higher = step(1, "提高倍速", "+");
  function sync() {
    lower.disabled = adjacentRate(input.valueAsNumber, -1, validate) === null;
    higher.disabled = adjacentRate(input.valueAsNumber, 1, validate) === null;
  }
  input.oninput = sync;
  sync();
}
