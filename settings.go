package main

import (
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io/fs"
	"log"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
)

// Settings are the slideshow options editable on /admin.
type Settings struct {
	Count      int     `json:"count"` // columns
	Rows       int     `json:"rows"`
	Duration   float64 `json:"duration"` // transition time in seconds
	Changes    int     `json:"changes"`  // photos replaced at once, 0 = all
	Border     int     `json:"border"`   // pixels, crop mode only
	BorderCol  string  `json:"bordercolor"`
	Outer      bool    `json:"outer"` // border around the screen edge
	OuterWidth int     `json:"outerwidth"`
	OuterCol   string  `json:"outercolor"`
	Seconds    float64 `json:"seconds"`
	Shuffle    bool    `json:"shuffle"`
	Single     *bool   `json:"single,omitempty"` // older setting; false now means Changes 0
	Order      string  `json:"order"`
	Transition string  `json:"transition"`
	Background string  `json:"background"`
	KenBurns   string  `json:"kenburns"`
	Fit        string  `json:"fit"`
	Refresh    int     `json:"refresh"`
	HUD        bool    `json:"hud"`
	Awake      bool    `json:"awake"`
	Fullscreen bool    `json:"fullscreen"`
}

// Environment variables still work, as the starting values before anything is saved.
func defaultSettings() Settings {
	s := Settings{
		Count:      envInt("IMAGES_PER_SLIDE", 2, 1, 16),
		Rows:       1,
		Duration:   0.9,
		Changes:    1,
		Border:     8,
		BorderCol:  "black",
		OuterWidth: 20,
		OuterCol:   "black",
		Seconds:    float64(envInt("SLIDE_SECONDS", 10, 1, 3600)),
		Shuffle:    envBool("SHUFFLE", true),
		Order:      "mtime_desc",
		Transition: strings.ToLower(getenv("TRANSITION", "random")),
		Background: strings.ToLower(getenv("BACKGROUND", "black")),
		KenBurns:   strings.ToLower(getenv("KEN_BURNS", "medium")),
		Fit:        "contain",
		Refresh:    60,
		Awake:      true,
		Fullscreen: true,
	}
	if !envBool("ONE_AT_A_TIME", true) {
		s.Changes = 0
	}
	switch s.KenBurns {
	case "true", "1", "yes", "on":
		s.KenBurns = "medium"
	case "false", "0", "no":
		s.KenBurns = "off"
	}
	if !slices.Contains(transitions, s.Transition) {
		s.Transition = "random"
	}
	if !slices.Contains(backgrounds, s.Background) {
		s.Background = "black"
	}
	if !slices.Contains(kenBurnsLevels, s.KenBurns) {
		s.KenBurns = "medium"
	}
	return s
}

var (
	transitions    = []string{"random", "fade", "slide", "slide-right", "slide-up", "zoom", "wipe", "none"}
	backgrounds    = []string{"black", "white", "darkgrey", "lightgrey", "blur"}
	borderColors   = []string{"black", "white", "darkgrey", "lightgrey"}
	kenBurnsLevels = []string{"off", "subtle", "medium", "strong", "extreme"}
	fits           = []string{"contain", "cover"}
	orders         = []string{"mtime_desc", "mtime_asc", "name_asc", "name_desc"}
)

func (s Settings) validate() error {
	switch {
	case s.Count < 1 || s.Count > 16:
		return errors.New("photos across must be 1 to 16")
	case s.Rows < 1 || s.Rows > 8:
		return errors.New("rows must be 1 to 8")
	case s.Duration < 0 || s.Duration > 10:
		return errors.New("transition time must be 0 to 10 seconds")
	case s.Seconds < 0.07 || s.Seconds > 3600:
		return errors.New("seconds must be 0.07 to 3600")
	case s.Refresh < 5 || s.Refresh > 3600:
		return errors.New("folder re-scan must be 5 to 3600 seconds")
	case s.Changes < 0 || s.Changes > 7:
		return errors.New("photos changed at once must be All or 1 to 7")
	case s.OuterWidth < 0 || s.OuterWidth > 100:
		return errors.New("outside border width must be 0 to 100")
	case !slices.Contains(borderColors, s.OuterCol):
		return errors.New("unknown outside border color")
	case s.Border < 0 || s.Border > 50:
		return errors.New("border width must be 0 to 50")
	case !slices.Contains(borderColors, s.BorderCol):
		return errors.New("unknown border color")
	case !slices.Contains(transitions, s.Transition),
		!slices.Contains(backgrounds, s.Background),
		!slices.Contains(kenBurnsLevels, s.KenBurns),
		!slices.Contains(fits, s.Fit),
		!slices.Contains(orders, s.Order):
		return errors.New("unknown option value")
	}
	return nil
}

type store struct {
	mu   sync.Mutex
	path string
	cur  Settings
}

func newStore(dir string) *store {
	st := &store{path: filepath.Join(dir, "settings.json"), cur: defaultSettings()}
	b, err := os.ReadFile(st.path)
	if errors.Is(err, fs.ErrNotExist) {
		return st
	}
	saved := st.cur
	if err == nil {
		err = json.Unmarshal(b, &saved)
	}
	if err == nil {
		// Earlier versions allowed faster timing; keep the other settings.
		if saved.Seconds > 0 && saved.Seconds < 0.07 {
			saved.Seconds = 0.07
		}
		if saved.Single != nil && !*saved.Single {
			saved.Changes = 0
		}
		saved.Single = nil
		// Earlier versions allowed up to 10; keep the other settings.
		if saved.Changes > 7 {
			saved.Changes = 7
		}
		err = saved.validate()
	}
	if err != nil {
		log.Printf("ignoring saved settings %s: %v", st.path, err)
		return st
	}
	st.cur = saved
	return st
}

func (st *store) get() Settings {
	st.mu.Lock()
	defer st.mu.Unlock()
	return st.cur
}

func (st *store) save(s Settings) error {
	st.mu.Lock()
	defer st.mu.Unlock()
	b, err := json.MarshalIndent(s, "", "  ")
	if err != nil {
		return err
	}
	tmp := st.path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o644); err != nil {
		return err
	}
	if err := os.Rename(tmp, st.path); err != nil {
		return err
	}
	st.cur = s
	return nil
}

// adminOnly asks for ADMIN_PASSWORD (any user name) when one is set.
func adminOnly(password string, next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if password != "" {
			_, got, ok := r.BasicAuth()
			if !ok || subtle.ConstantTimeCompare([]byte(got), []byte(password)) != 1 {
				w.Header().Set("WWW-Authenticate", `Basic realm="Frameserve settings"`)
				http.Error(w, "admin password required", http.StatusUnauthorized)
				return
			}
		}
		next(w, r)
	}
}

func registerSettings(mux *http.ServeMux, st *store, password string) {
	mux.HandleFunc("/api/config", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		_ = json.NewEncoder(w).Encode(st.get())
	})

	mux.HandleFunc("/admin", adminOnly(password, func(w http.ResponseWriter, r *http.Request) {
		serveEmbeddedFile(w, r, "static/admin.html", "text/html; charset=utf-8")
	}))

	mux.HandleFunc("/api/settings", adminOnly(password, func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			w.Header().Set("Allow", http.MethodPost)
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		// Requiring JSON stops other websites from submitting this form.
		if ct, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type")); ct != "application/json" {
			http.Error(w, "expected JSON", http.StatusUnsupportedMediaType)
			return
		}
		s := st.get()
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
		dec.DisallowUnknownFields()
		if err := dec.Decode(&s); err != nil {
			http.Error(w, "invalid settings", http.StatusBadRequest)
			return
		}
		s.Single = nil
		if err := s.validate(); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		if err := st.save(s); err != nil {
			log.Printf("save settings: %v", err)
			http.Error(w, "could not save: the /config folder is missing or not writable", http.StatusInternalServerError)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}))
}
