export const libraryPicker = {
  id: 'youtube-manager-library',
  mode: 'readwrite',
  startIn: 'videos',
  suggestedWindowsPath: 'D:\\YouTubeManager',
  canPassSuggestedPathToPicker: false,
} as const;

export const filesystemConstraints = {
  pickerRequiresUserGesture: true,
  pickerUnavailableInServiceWorker: true,
  handlesBelongInIndexedDb: true,
  contentScriptIndexedDbIsThePageOrigin: true,
  permissionMayRequireAnotherVisit: true,
  silentDeletionAllowed: false,
} as const;
