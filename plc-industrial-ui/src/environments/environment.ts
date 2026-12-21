export const environment = {
  production: false,
  connectionManagerBasePath: 'http://localhost:8082',
  apiBasePath: 'http://localhost:8080',
  keycloak: {
    url: 'https://keycloak.lab.harald-hiergeist.de/',
    realm: 'industrial',
    clientId: 'plc-industrial-ui'
  }
};
