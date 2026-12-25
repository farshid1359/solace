# SOLACE — SOLution-set Analysis & Certified Enumeration

A desktop application (Windows) for finding, proving and inspecting **all** solutions of
nonlinear partial differential equations that have more than one solution.

![Certify & Discover: reaction-diffusion](screenshots/solace_reaction_diffusion.png)

| Module | What it does | Research code |
|---|---|---|
| **Certify & Discover** | Searches for the multiple solutions of five benchmark problems (Bratu, reaction–diffusion, boundary layer, 2D quadratic nonlinearity, Allen–Cahn) with (deflated) Newton's method from random initial guesses, and proves every solution with a rigorous a posteriori Krawczyk certificate: error bound, uniqueness radius and Morse index. Only certified, pairwise distinct solutions are reported; results export to CSV/JSON. | [certified-multiple-pde-solutions](https://github.com/farshid1359/certified-multiple-pde-solutions) |
| **Solution-Set Operator** | A trained network proposes the whole set of solutions in one evaluation; each proposal is refined by Newton's method and certified. | manuscript in preparation |

## Screenshots

| | |
|---|---|
| ![Bratu](screenshots/solace_bratu.png) | ![2D quadratic](screenshots/solace_quadratic_2d.png) |

## Running from source

Requirements: Node.js (18 or later) and Python 3.11 with the packages in `requirements.txt`.

```
git clone https://github.com/farshid1359/solace
git clone https://github.com/farshid1359/certified-multiple-pde-solutions Certified_Multiple_PDE_Solutions
cd solace
pip install -r requirements.txt
npm install
npm start
```

The computation engine (`backend/server.py`) imports the certificate code from the folder
`Certified_Multiple_PDE_Solutions/code` next to this one. Another location can be set with the
environment variable `SOLACE_PAPERS_ROOT`; if Python is not on the PATH, set `SOLACE_PYTHON` to
the full path of `python.exe`. `npm run dist` builds a Windows installer with electron-builder.

## Using it

1. Open **Certify & Discover**, choose a problem, adjust the parameters, press **Run**.
2. Watch the progress; press **Stop** at any time.
3. Click a solution in the table (1D) or a thumbnail (2D) to inspect it; export to CSV/JSON.
4. **Settings** switches between system, light and dark themes.

## Files

```
main.js            Electron main process (window, engine management)
preload.js         secure bridge between interface and main process
renderer/          user interface (index.html, styles.css, app.js, assets)
backend/server.py  Python computation engine (JSON lines over stdin/stdout)
```

## License

MIT, see `LICENSE`.
