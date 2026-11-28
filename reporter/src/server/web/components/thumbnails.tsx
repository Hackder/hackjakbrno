// Images as a grid of square thumbnails, each a link to the full image in
// a new tab, its file name under it (a report's attachments).

export interface Thumbnail {
  /** The image, shown cropped and opened in full. */
  src: string;
  name: string;
}

export function Thumbnails({ images }: { images: Thumbnail[] }) {
  return (
    <ul class="grid grid-cols-[repeat(auto-fill,minmax(8rem,1fr))] gap-3">
      {images.map((image) => (
        <li key={image.src} class="min-w-0">
          <a
            href={image.src}
            target="_blank"
            rel="noopener noreferrer"
            title={image.name}
            class="group block"
          >
            <img
              src={image.src}
              alt={image.name}
              loading="lazy"
              class="bg-subtle aspect-square w-full rounded-md border object-cover transition-opacity duration-150 group-hover:opacity-80"
            />
            <span class="text-fg-2 text-2xs mt-1 block truncate">
              {image.name}
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}
