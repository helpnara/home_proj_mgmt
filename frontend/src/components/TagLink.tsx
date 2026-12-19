/**
 * 태그 한 개 — 누르면 그 태그가 붙은 일 · 일지를 찾는다 (가정용 TODO 53).
 *
 * 예전에는 태그가 글자일 뿐이었다. 일지에 붙인 태그는 그 일 화면 안에서만 쓰여, "병원" 이라고 붙여 둔 일지를
 * 집 전체에서 모아 볼 길이 없었다. 찾기의 `태그:` 칸이 일지의 태그도 보게 하고, 태그를 그리로 가는 링크로 만든다.
 */
export function tagQuery(tag: string): string {
  return /\s/.test(tag) ? `태그:"${tag}"` : `태그:${tag}`;
}

export default function TagLink({ tag }: { tag: string }) {
  return (
    <a className="tag tag-link" href={`#/search?q=${encodeURIComponent(tagQuery(tag))}`} title={`'${tag}' 태그가 붙은 일 · 일지 찾기`}>
      {tag}
    </a>
  );
}
