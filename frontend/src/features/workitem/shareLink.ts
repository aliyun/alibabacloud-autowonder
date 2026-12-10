/** Work item share text: `<platform URL>/workitems/<id> 《<title>》` — pasted into IM, both the link and the title survive. */
export function buildWorkitemShareText(
  baseUrl: string,
  workitemId: number | string,
  title: string,
): string {
  return `${baseUrl}/workitems/${workitemId} 《${title}》`;
}
