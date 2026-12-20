FROM quay.io/keycloak/keycloak:26.8.3 AS builder

# Enable health and metrics support
ENV KC_HEALTH_ENABLED=true
ENV KC_METRICS_ENABLED=true

# Configure a database vendor
ENV KC_DB=postgres

RUN /opt/keycloak/bin/kc.sh build

FROM quay.io/keycloak/keycloak:26.8.3
COPY --from=builder /opt/keycloak/ /opt/keycloak/

COPY ./singular-keycloak-database-federation/dist /opt/keycloak/providers
# Keycloak ships its own PostgreSQL driver. The provider's older copy shadows it, and Keycloak 26
# then can't connect to its own database ("PGConnection.setQueryTimeout").
RUN rm /opt/keycloak/providers/postgresql-*.jar
COPY ./theme/coursemology-keycloakify-keycloak-theme-8.0.0.jar /opt/keycloak/providers/coursemology-keycloakify-keycloak-theme-8.0.0.jar
COPY ./import/coursemology_realm.json /opt/keycloak/data/import/coursemology_realm.json

ENTRYPOINT ["/opt/keycloak/bin/kc.sh"]
