/** Every text that did not come from this code goes through here before reaching HTML. */
export const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/**
 * Characters that show nothing or reorder the text around them, so a text could look different from what it says.
 * Line breaks and tabs are among them: handle white space first. The invisible ones that emoji are made of are left
 * alone where they belong, because there they do show. So are up to two accents on a letter; more could cover the lines
 * around it.
 */
export const HIDDEN_CHARACTERS =
  /(?:[[\p{C}\p{Default_Ignorable_Code_Point}\u2800\uFFFC]--[\u200D\uFE0E\uFE0F]]|(?<![\p{Extended_Pictographic}\p{So}])[\uFE0E\uFE0F](?!(?<=[0-9#*]\uFE0F)\u20E3)|(?<!\p{Extended_Pictographic}[\uFE0F\p{Emoji_Modifier}]?)\u200D|\u200D(?!\p{Extended_Pictographic})|(?<=\p{M}{2})\p{M})+/gv;
