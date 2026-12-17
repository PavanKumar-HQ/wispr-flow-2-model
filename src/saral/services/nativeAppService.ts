export interface BackButtonRegistry {
  hasOpenModal: () => boolean;
  closeActiveModal: () => boolean;
  canNavigateBack: () => boolean;
  navigateBack: () => void;
}

export function registerBackButtonHandler(_registry: BackButtonRegistry) {}

export function unregisterBackButtonHandler() {}

export async function initializeNativeApp(_isDarkMode: boolean = false): Promise<void> {}

export async function updateNativeStatusBar(_isDarkMode: boolean): Promise<void> {}
