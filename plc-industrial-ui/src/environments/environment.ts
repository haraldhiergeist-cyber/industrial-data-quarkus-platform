export const environment = {
  production: false,

  connectionManagerBasePath:
    'https://plc-api-quarkus.lab.harald-hiergeist.de',

  apiBasePath:
    'https://plc-query-quarkus.lab.harald-hiergeist.de',

  keycloak: {
    url: 'https://keycloak.lab.harald-hiergeist.de/',
    realm: 'industrial',
    clientId: 'plc-industrial-ui'
  }
};