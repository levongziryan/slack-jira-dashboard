// Распознавание горизонтального свайпа. Вынесено из компонента, чтобы проверять без браузера.
export const SWIPE_TRIGGER = 88; // сдвиг в точках, после которого действие срабатывает
const EDGE = 24; // у края экрана телефон сам листает страницы назад и вперёд

export type SwipeAxis = 'x' | 'y' | null;

// Куда ведут палец: по горизонтали или прокручивают список. null: движение ещё слишком мало.
export function swipeAxis(dx: number, dy: number): SwipeAxis {
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 10) return null;
  return Math.abs(dx) > Math.abs(dy) * 1.5 ? 'x' : 'y';
}

export const canStartSwipe = (x: number, screenWidth: number) => x >= EDGE && x <= screenWidth - EDGE;

export function swipeResult(dx: number): 'left' | 'right' | null {
  return dx >= SWIPE_TRIGGER ? 'right' : dx <= -SWIPE_TRIGGER ? 'left' : null;
}
