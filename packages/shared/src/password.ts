// What a new password must be like. The page says it while somebody types, and the server insists on it.

export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 200;

/** The ones that everybody tries first, without digits and signs around them (`bare`). */
const COMMON = new Set(
  `password passwort passwords motdepasse contrasena senha parola letmein welcome wilkommen willkommen bienvenue changeme changemeplease changeit
  iloveyou ilovegod loveyou lovely princess sunshine football baseball basketball superman batman spiderman starwars pokemon
  dragon monkey shadow master jordan michael jennifer michelle charlie ashley daniel jessica computer internet samsung
  whatever trustno freedom flower cheese chocolate cookie secret topsecret mypassword thepassword newpassword yourpassword
  passwordpassword admin administrator adminadmin root rootroot user username guest login signin access default test testtest testing
  qwerty qwertyuiop qwertz qwertzuiop azerty azertyuiop asdfgh asdfghjkl zxcvbn zxcvbnm yxcvbnm qazwsx qazwsxedc
  abcdefgh abcdefghi abcdefghij abcabc abcd abcde abcdef aaaaaaaa hello hellohello helloworld google facebook linkedin
  writer writers writersroom screenplay screenwriter script movie movies film cinema hollywood`.split(/\s+/),
);

const SEQUENCES = ['01234567890123456789', '98765432109876543210', 'abcdefghijklmnopqrstuvwxyz', 'qwertyuiopasdfghjklzxcvbnm', 'qwertzuiopasdfghjklyxcvbnm', '1q2w3e4r5t6z7u8i9o0p', '1q2w3e4r5t6y7u8i9o0p', '1qaz2wsx3edc4rfv5tgb'];

/** What is left when the usual tricks are taken back: P@ssw0rd!23 is "password". */
const bare = (text: string) =>
  text
    .toLowerCase()
    .replace(/^[^a-z@$]+|[^a-z@$]+$/g, '')
    .replace(/[@4]/g, 'a')
    .replace(/0/g, 'o')
    .replace(/[$5]/g, 's')
    .replace(/[1!|]/g, 'i')
    .replace(/3/g, 'e')
    .replace(/7/g, 't')
    .replace(/[^a-z]/g, '');

/** The signs at the ends can be letters ($unshine) or only signs (Password@123). */
const common = (password: string) => [password, password.replace(/^[^a-z]+|[^a-z]+$/gi, '')].some((text) => COMMON.has(bare(text)));

const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** Why this cannot be somebody's new password, in words for that person; null when it can. */
export function passwordProblem(password: string, { email = '', name = '' }: { email?: string; name?: string } = {}): string | null {
  if ([...password].length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (password.length > MAX_PASSWORD_LENGTH) return `Use at most ${MAX_PASSWORD_LENGTH} characters.`;
  const text = plain(password);
  if (new Set(password.toLowerCase()).size < 4 || (text && SEQUENCES.some((row) => row.includes(text))) || (common(password) && text.length < 16)) {
    return 'This is one of the first passwords that somebody would try. Three or four words in a row are easy to remember and hard to guess.';
  }
  const own = [email, email.split('@')[0]!, name].map(plain).filter((part) => part.length >= 3);
  const rest = own.reduce((left, part) => left.replaceAll(part, ''), text);
  if (rest !== text && rest.replace(/\d/g, '').length < 3 && rest.length < 5) return 'This is almost only your name or your address. Three or four words in a row are easy to remember and hard to guess.';
  return null;
}
