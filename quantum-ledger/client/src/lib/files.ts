/** Hands a file to the user, who is asked where to save it. */
export function saveFile(file: Blob, name: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = name;
  link.click();
  // Not right away, because the download still has to read it.
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}
