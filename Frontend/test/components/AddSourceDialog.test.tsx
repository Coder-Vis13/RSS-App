import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AddSourceDialog } from '../../src/components/sidebar/dialogs/AddSourceDialog';

function renderDialog() {
  const onAdd = vi.fn().mockResolvedValue(undefined);
  const onClose = vi.fn();
  render(<AddSourceDialog open onClose={onClose} onAdd={onAdd} />);
  return { onAdd, onClose };
}

describe('AddSourceDialog', () => {
  afterEach(cleanup);

  it('adds the source once when Enter is pressed', async () => {
    const { onAdd, onClose } = renderDialog();
    await userEvent.type(
      screen.getByPlaceholderText('https://example.com'),
      'https://www.theverge.com{Enter}',
    );

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onAdd).toHaveBeenCalledExactlyOnceWith('https://www.theverge.com');
  });

  it('does not add the source when cancelled', async () => {
    const { onAdd, onClose } = renderDialog();
    await userEvent.type(
      screen.getByPlaceholderText('https://example.com'),
      'https://www.theverge.com',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onClose).toHaveBeenCalled();
    expect(onAdd).not.toHaveBeenCalled();
  });
});
