// The privacy notice in a panel or dialog test: it comes folded, so unfold
// it and read all of it.

import { act, fireEvent, screen } from '@testing-library/react';

/** Click "Read more" and return the text of the whole notice. */
export async function fullNotice() {
  const more = await screen.findByRole('button', { name: 'Read more' });
  await act(async () => { fireEvent.click(more); });
  return document.querySelector('[data-privacy-notice="full"]').textContent;
}
