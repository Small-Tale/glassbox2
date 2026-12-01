function illustration(color: string) {
  const source = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#e7eaef"/><circle cx="160" cy="100" r="65" fill="${color}"/></svg>`;
  return {
    source,
    url: `data:image/svg+xml,${encodeURIComponent(source)}`,
    content_type: 'image/svg+xml',
    size: source.length,
    revision: color,
  };
}
export const fixtureImages = { before: illustration('#506b91'), after: illustration('#3b7c68') };
