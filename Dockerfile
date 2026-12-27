# ---- build ----
FROM golang:1.22 AS build
WORKDIR /src

COPY go.mod ./
RUN go mod download

COPY . ./
ARG TARGETARCH
RUN CGO_ENABLED=0 GOOS=linux GOARCH=${TARGETARCH} go build -trimpath -ldflags="-s -w" -o /out/frameserve .
RUN mkdir /out/config

# ---- runtime ----
FROM gcr.io/distroless/static:nonroot
WORKDIR /
COPY --from=build /out/frameserve /frameserve
COPY --from=build --chown=nonroot:nonroot /out/config /config

EXPOSE 80
USER nonroot:nonroot
ENTRYPOINT ["/frameserve"]
