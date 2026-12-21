package com.plc.connection.api;

import java.net.URI;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.regex.Pattern;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.fabric8.kubernetes.api.model.GenericKubernetesResource;
import io.fabric8.kubernetes.api.model.ObjectMetaBuilder;
import io.fabric8.kubernetes.client.KubernetesClient;
import io.fabric8.kubernetes.client.KubernetesClientException;
import io.fabric8.kubernetes.client.dsl.base.ResourceDefinitionContext;
import jakarta.annotation.security.RolesAllowed;
import jakarta.inject.Inject;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.DELETE;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.PATCH;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.PUT;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.PathParam;
import jakarta.ws.rs.Produces;
import jakarta.ws.rs.WebApplicationException;
import jakarta.ws.rs.core.MediaType;
import jakarta.ws.rs.core.Response;
import org.eclipse.microprofile.config.inject.ConfigProperty;

/**
 * An admin-only API for PLCConnection custom resources. Fleet owns the CRD and Operator;
 * this API only writes the namespaced PLCConnection instances.
 */
@Path("/api/connections")
@Produces(MediaType.APPLICATION_JSON)
@Consumes(MediaType.APPLICATION_JSON)
@RolesAllowed("admin")
public class PlcConnectionResource {
    private static final Pattern DNS_NAME =
            Pattern.compile("[a-z0-9](?:[-a-z0-9]*[a-z0-9])?");
    private static final ResourceDefinitionContext CR = new ResourceDefinitionContext.Builder()
            .withGroup("plc.hiergeist.de")
            .withVersion("v1alpha1")
            .withKind("PLCConnection")
            .withPlural("plcconnections")
            .withNamespaced(true)
            .build();

    @Inject KubernetesClient kubernetes;
    @Inject ObjectMapper json;
    @ConfigProperty(name = "plc.connections.namespace")
    String namespace;

    public record Tag(String name, String address, String javaDataType) {}

    /** resourceVersion protects concurrent edits. active is a desired state, not the live PLC status. */
    public record Connection(String name, String resourceVersion, Boolean active,
                             String source, String connectionString, String pollInterval,
                             String readTimeout, String vectorURL, List<Tag> tags) {}

    public record ActiveUpdate(Boolean active, String resourceVersion) {}

    @GET
    public List<Connection> list() {
        try {
            return kubernetes.genericKubernetesResources(CR).inNamespace(namespace).list()
                    .getItems().stream().map(this::toDto)
                    .sorted(Comparator.comparing(Connection::name)).toList();
        } catch (KubernetesClientException e) {
            throw apiFailure(e);
        }
    }

    @GET
    @Path("{name}")
    public Connection get(@PathParam("name") String name) {
        try {
            return toDto(getRequired(name));
        } catch (KubernetesClientException e) {
            throw apiFailure(e);
        }
    }

    @POST
    public Response create(Connection request) {
        validate(request, false);
        var resource = new GenericKubernetesResource();
        resource.setApiVersion("plc.hiergeist.de/v1alpha1");
        resource.setKind("PLCConnection");
        resource.setMetadata(new ObjectMetaBuilder()
                .withName(request.name()).withNamespace(namespace).build());
        resource.setAdditionalProperty("spec", desiredSpec(request));
        try {
            Connection created = toDto(kubernetes.genericKubernetesResources(CR)
                    .inNamespace(namespace).resource(resource).create());
            return Response.created(URI.create("/api/connections/" + created.name()))
                    .entity(created).build();
        } catch (KubernetesClientException e) {
            throw apiFailure(e);
        }
    }

    @PUT
    @Path("{name}")
    public Connection update(@PathParam("name") String name, Connection request) {
        validate(request, true);
        if (!name.equals(request.name())) {
            throw badRequest("Name der Verbindung darf nicht verändert werden");
        }
        try {
            var current = getRequired(name);
            checkVersion(current, request.resourceVersion());
            current.setAdditionalProperty("spec", desiredSpec(request));
            return toDto(kubernetes.genericKubernetesResources(CR)
                    .inNamespace(namespace).resource(current).update());
        } catch (KubernetesClientException e) {
            throw apiFailure(e);
        }
    }

    @PATCH
    @Path("{name}/active")
    public Connection changeActive(@PathParam("name") String name, ActiveUpdate request) {
        if (request == null || request.active() == null) {
            throw badRequest("active ist erforderlich");
        }
        if (request.resourceVersion() == null || request.resourceVersion().isBlank()) {
            throw badRequest("resourceVersion ist erforderlich");
        }
        try {
            var current = getRequired(name);
            checkVersion(current, request.resourceVersion());
            @SuppressWarnings("unchecked")
            var spec = new LinkedHashMap<>((Map<String, Object>) current
                    .getAdditionalProperties().get("spec"));
            spec.put("active", request.active());
            current.setAdditionalProperty("spec", spec);
            return toDto(kubernetes.genericKubernetesResources(CR)
                    .inNamespace(namespace).resource(current).update());
        } catch (KubernetesClientException e) {
            throw apiFailure(e);
        }
    }

    @DELETE
    @Path("{name}")
    public Response delete(@PathParam("name") String name) {
        try {
            var current = getRequired(name);
            kubernetes.genericKubernetesResources(CR).inNamespace(namespace)
                    .resource(current).delete();
            return Response.noContent().build();
        } catch (KubernetesClientException e) {
            throw apiFailure(e);
        }
    }

    private GenericKubernetesResource getRequired(String name) {
        var current = kubernetes.genericKubernetesResources(CR)
                .inNamespace(namespace).withName(name).get();
        if (current == null) {
            throw new WebApplicationException("PLCConnection nicht gefunden", 404);
        }
        return current;
    }

    private void checkVersion(GenericKubernetesResource current, String version) {
        if (!Objects.equals(current.getMetadata().getResourceVersion(), version)) {
            throw new WebApplicationException("PLCConnection wurde inzwischen geändert. Bitte neu laden.", 409);
        }
    }

    private Connection toDto(GenericKubernetesResource item) {
        @SuppressWarnings("unchecked")
        Map<String, Object> spec = (Map<String, Object>)
                item.getAdditionalProperties().getOrDefault("spec", Map.of());
        List<Tag> tags = json.convertValue(spec.getOrDefault("tags", List.of()),
                new TypeReference<List<Tag>>() {});
        return new Connection(item.getMetadata().getName(), item.getMetadata().getResourceVersion(),
                !Boolean.FALSE.equals(spec.get("active")),
                value(spec.get("source")), value(spec.get("connectionString")),
                value(spec.getOrDefault("pollInterval", "1s")),
                value(spec.getOrDefault("readTimeout", "5s")), value(spec.get("vectorURL")),
                tags);
    }

    private static String value(Object object) {
        return object == null ? "" : object.toString();
    }

    private static Map<String, Object> desiredSpec(Connection request) {
        Map<String, Object> spec = new LinkedHashMap<>();
        spec.put("active", request.active() == null || request.active());
        spec.put("source", request.source());
        spec.put("connectionString", request.connectionString());
        spec.put("pollInterval", request.pollInterval());
        spec.put("readTimeout", request.readTimeout());
        spec.put("vectorURL", request.vectorURL());
        List<Map<String, String>> tags = new ArrayList<>();
        if (request.tags() != null) {
            for (Tag tag : request.tags()) {
                var value = new LinkedHashMap<String, String>();
                value.put("name", tag.name());
                value.put("address", tag.address());
                if (tag.javaDataType() != null && !tag.javaDataType().isBlank()) {
                    value.put("javaDataType", tag.javaDataType());
                }
                tags.add(value);
            }
        }
        spec.put("tags", tags);
        return spec;
    }

    private static void validate(Connection request, boolean update) {
        if (request == null || request.name() == null || request.name().length() > 63
                || !DNS_NAME.matcher(request.name()).matches()) {
            throw badRequest("name muss ein gültiger Kubernetes-DNS-Name (max. 63 Zeichen) sein");
        }
        require(request.source(), "source");
        require(request.connectionString(), "connectionString");
        require(request.pollInterval(), "pollInterval");
        require(request.readTimeout(), "readTimeout");
        require(request.vectorURL(), "vectorURL");
        if (update) {
            require(request.resourceVersion(), "resourceVersion");
        }
        if (request.tags() != null) {
            for (var tag : request.tags()) {
                if (tag == null) throw badRequest("Leerer Tag");
                require(tag.name(), "tags.name");
                require(tag.address(), "tags.address");
            }
        }
    }

    private static void require(String value, String field) {
        if (value == null || value.isBlank()) throw badRequest(field + " ist erforderlich");
    }

    private static WebApplicationException badRequest(String message) {
        return new WebApplicationException(message, 400);
    }

    private static WebApplicationException apiFailure(KubernetesClientException e) {
        int status = e.getCode();
        if (status < 400 || status > 599) status = 503;
        // Never leak kubeconfig/credentials or PLC connection strings in error bodies.
        return new WebApplicationException("Kubernetes API Fehler (HTTP " + status + ")", status);
    }
}
