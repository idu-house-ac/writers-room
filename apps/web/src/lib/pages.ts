/** How long a script is. Nobody counts the pages of one in which nothing is written yet. */
export const pagesText = (count: number, none: string): string => (count < 1 ? none : count === 1 ? '1 page' : `${count} pages`);
