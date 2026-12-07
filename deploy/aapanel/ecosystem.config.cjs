module.exports = {
  apps: [
    {
      name: 'ambulance-server',
      cwd: './apps/server',
      script: 'src/index.ts',
      interpreter: 'node',
      env: {
        NODE_ENV: 'production',
        PORT: '7629',
      },
    },
    {
      name: 'ambulance-admin',
      cwd: './apps/admin-panel',
      script: 'node_modules/next/dist/bin/next',
      args: 'start -p 7925 -H 127.0.0.1',
      env: {
        NODE_ENV: 'production',
        PORT: '7925',
        NEXT_PUBLIC_SERVER_URL: 'https://ambulance.redignex.in',
      },
    },
  ],
};
