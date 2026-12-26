// Windows reserves these nine punctuation marks and the C0 range (0–31)
// within a path component. Keep DEL and all printable Unicode characters.
function invalidWindowsCharacter(character: string) {
  return character.charCodeAt(0) < 32 || '<>:"/\\|?*'.includes(character)
}

export function hasInvalidWindowsCharacter(value: string) {
  for (const character of value) {
    if (invalidWindowsCharacter(character)) return true
  }
  return false
}

export function replaceInvalidWindowsCharacters(value: string) {
  return Array.from(value, character => invalidWindowsCharacter(character) ? '_' : character).join('')
}
