import {it,expect} from 'vitest';
import {editKind} from '../src/edit-intent.js';
it.each(['Замени картинки','Исправь картинки: они должны соответствовать описанным мемам','Хочу изменить изображение, а не текст','Поменяй фото, не меняй текст','Текст оставь как есть, замени картинки','Поменяй картинку под текст','Картинки не соответствуют тексту, замени их'])('preserves text for image edit: %s',revision=>{
 expect(editKind(revision)).toBe('images');
});
it.each(['сократи вступление','измени текст','сделай короче'])('keeps text-only edits: %s',revision=>expect(editKind(revision)).toBe('text'));
it.each(['замени картинки и сократи текст','Обнови текст и картинки','добавь хэштеги и поменяй фото'])('recognizes mixed edits: %s',revision=>expect(editKind(revision)).toBe('both'));
