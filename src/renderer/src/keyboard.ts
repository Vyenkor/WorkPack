// Some IMEs still send the last candidate-selection key as 229 after
// compositionend, when KeyboardEvent.isComposing has already become false.
export function isImeKey(event: KeyboardEvent) {
  return event.isComposing || event.keyCode === 229
}

export function submitOnEnter(event: KeyboardEvent, submit: () => void) {
  if (event.key !== 'Enter' || isImeKey(event)) return
  event.preventDefault()
  submit()
}
