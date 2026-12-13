const { build, Arch, Platform } = require('electron-builder');

async function buildStorePackage() {
  const identityName = process.env.TCW_STORE_IDENTITY?.trim();
  const publisher = process.env.TCW_STORE_PUBLISHER?.trim();
  const publisherDisplayName = process.env.TCW_STORE_PUBLISHER_DISPLAY_NAME?.trim();
  if (!/^[a-z\d.-]{3,50}$/i.test(identityName || '') ||
      !/^CN=.+/i.test(publisher || '') || !publisherDisplayName) {
    throw new Error('Set TCW_STORE_IDENTITY, TCW_STORE_PUBLISHER and TCW_STORE_PUBLISHER_DISPLAY_NAME from Partner Center Product identity.');
  }
  const version = process.env.TCW_STORE_VERSION?.trim();
  if (version && (!/^\d+\.\d+\.\d+\.0$/.test(version) || version.split('.').some(part => Number(part) > 65535))) {
    throw new Error('TCW_STORE_VERSION must be a four-part Windows Store package version ending in .0.');
  }

  await build({
    targets: Platform.WINDOWS.createTarget(['appx'], Arch.x64),
    publish: 'never',
    config: {
      ...(version ? { extraMetadata: { version: version.split('.').slice(0, 3).map(Number).join('.') } } : {}),
      directories: { output: 'dist/store' },
      appx: {
        applicationId: 'TcwHrSoftware',
        identityName,
        publisher,
        publisherDisplayName,
        capabilities: ['runFullTrust', 'internetClient', 'webcam', 'location'],
        artifactName: 'TCW-HR-Software-\${version}-\${arch}.\${ext}',
      },
    },
  });
}

buildStorePackage().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
