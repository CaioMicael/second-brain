/** Every text that did not come from this code goes through here before reaching HTML. */
export const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/**
 * Characters that show nothing or reorder the text around them, so a text could look different from what it says.
 * Line breaks and tabs are among them: handle white space first. The two that emoji are made of are left alone where
 * they belong, because there they do show.
 */
export const HIDDEN_CHARACTERS =
  /(?:[[\p{C}\p{Default_Ignorable_Code_Point}\u2800]--[\u200D\uFE0F]]|(?<!\p{Extended_Pictographic})\uFE0F|(?<!\p{Extended_Pictographic}[\uFE0F\p{Emoji_Modifier}]?)\u200D|\u200D(?!\p{Extended_Pictographic}))+/gv;
