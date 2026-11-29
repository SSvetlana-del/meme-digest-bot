export type EditKind='text'|'images'|'both';
/** Image-only edits must not accidentally rewrite a caption or restart research. */
export function editKind(revision:string):EditKind{
 const input=revision.normalize('NFKC').toLowerCase();
 const images=/картин|изображ|иллюстрац|фото|облож|\bimages?\b|\bpictures?\b/.test(input);
 if(!images)return 'text';
 const changes=input.replace(/(?:не\s+(?:меняй|менять|изменяй|изменять|трогай|переписывай)|(?:текст|пост|подпись)\s+(?:оставь|сохрани))[^,;.\n]*/gu,'').replace(/(?:а\s+)?не\s+(?:текст|пост|подпись)/gu,'');
 const text=/(?:перепиш|сократ|укорот|удлин|хэштег|заголов|вступлен|абзац|тон\b)|(?:измени|поменяй|замени|исправь|обнови|добавь|убери)(?:\s+(?:этот|сам|только|также|ещё|еще|весь|готовый|основной|в|к|из)){0,3}\s+(?:текст|пост|подпись)|(?:текст|пост|подпись)\s+(?:(?:сделай|пожалуйста)\s+)?(?:короче|длиннее|перепиш|измени|поменяй|замени|исправь|обнови)/u.test(changes);
 return text?'both':'images';
}
