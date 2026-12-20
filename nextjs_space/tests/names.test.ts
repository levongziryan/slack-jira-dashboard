import test from 'node:test';
import assert from 'node:assert/strict';
import { abbreviateNames, isSelfName, personalize, selfToI, shortName } from '@/lib/names';

const ME = ['Иван Петров', 'Ivan Petrov'];

test('имя владельца заменяется на «я» с учётом падежа', () => {
  assert.equal(selfToI('Задачу делает Иван Петров', ME), 'Задачу делает я');
  assert.equal(selfToI('Передали Ивану Петрову', ME), 'Передали мне');
  assert.equal(selfToI('Согласовано с Иваном Петровым', ME), 'Согласовано со мной');
  assert.equal(selfToI('Пришли к Ивану Петрову', ME), 'Пришли ко мне');
  assert.equal(selfToI('Ждут Ивана Петрова', ME), 'Ждут меня');
});

test('имена на гласную и «й»: падеж определяется верно', () => {
  const anna = ['Анна Смирнова'];
  assert.equal(selfToI('Передали Анне Смирновой', anna), 'Передали мне');
  assert.equal(selfToI('Ждут Анну Смирнову', anna), 'Ждут меня');
  assert.equal(selfToI('Решили с Анной Смирновой', anna), 'Решили со мной');
  assert.equal(selfToI('Ждут Андрея Котова', ['Андрей Котов']), 'Ждут меня');
  assert.equal(selfToI('Передали Андрею Котову', ['Андрей Котов']), 'Передали мне');
});

test('в начале предложения местоимение с большой буквы', () => {
  assert.equal(selfToI('Иван Петров проверит', ME), 'Я проверит');
  assert.equal(selfToI('Готово. Петров Иван проверит', ME), 'Готово. Я проверит');
});

test('латинский вариант имени тоже заменяется', () => {
  assert.equal(selfToI('ask Ivan Petrov', ME), 'ask я');
});

test('без имени владельца текст не меняется', () => {
  assert.equal(selfToI('Иван Петров проверит', []), 'Иван Петров проверит');
  assert.equal(selfToI('Иван Петров проверит', ['Иван']), 'Иван Петров проверит');
});

test('другие люди сокращаются, падеж фамилии сохраняется', () => {
  assert.equal(abbreviateNames('Анна Смирнова ответила', ['Анна Смирнова']), 'А.Смирнова ответила');
  assert.equal(abbreviateNames('Написать Анне Смирновой', ['Анна Смирнова']), 'Написать А.Смирновой');
  assert.equal(abbreviateNames('Смирнова Анна ответила', ['Анна Смирнова']), 'А.Смирнова ответила');
});

test('часть чужого слова за имя не принимается', () => {
  assert.equal(abbreviateNames('Суперанна Смирнова', ['Анна Смирнова']), 'Суперанна Смирнова');
});

test('владелец в списке имён не сокращается, а становится «я»', () => {
  assert.equal(personalize('Анна Смирнова и Иван Петров', ['Анна Смирнова', 'Иван Петров'], ME), 'А.Смирнова и я');
});

test('короткое имя для полей', () => {
  assert.equal(shortName('Анна Смирнова', ME), 'А.Смирнова');
  assert.equal(shortName('Ivan Petrov', ME), 'я');
  assert.equal(shortName('Поддержка', ME), 'Поддержка');
  assert.equal(shortName(null, ME), '');
  assert.equal(isSelfName('Петров Иван Сергеевич', ME), true);
  assert.equal(isSelfName('Иван Сидоров', ME), false);
});
