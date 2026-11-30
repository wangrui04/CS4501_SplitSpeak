// Test-only helpers.

// Calls a React event handler straight from an element's props.
// React skips handlers on disabled buttons, so this is the only way to
// check that a handler's own guard (e.g. against a double submit) holds
// even if it runs while the button is disabled.
export function invokeReactHandler(element, name, event = { preventDefault() {} }) {
  const key = Object.keys(element).find((k) => k.startsWith('__reactProps$'));
  return element[key][name](event);
}
