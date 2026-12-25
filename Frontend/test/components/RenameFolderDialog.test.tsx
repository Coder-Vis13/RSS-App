import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RenameFolderDialog } from '../../src/components/sidebar/dialogs/RenameFolderDialog';

afterEach(cleanup);

it('renames the folder once when Enter is pressed, and not on Cancel', async () => {
  const handleRenameFolder = vi.fn();
  const resetState = vi.fn();
  render(
    <RenameFolderDialog
      open
      onOpenChange={vi.fn()}
      folderName="News"
      setFolderName={vi.fn()}
      renameError={null}
      handleRenameFolder={handleRenameFolder}
      resetState={resetState}
    />,
  );

  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(resetState).toHaveBeenCalledOnce();
  expect(handleRenameFolder).not.toHaveBeenCalled();

  await userEvent.type(screen.getByPlaceholderText('Folder name'), '{Enter}');
  expect(handleRenameFolder).toHaveBeenCalledOnce();
});
