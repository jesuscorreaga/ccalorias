ast = __import__("ast")
json = __import__("json")
sys = __import__("sys")
Path = __import__("pathlib").Path


RUTAS = {
    "Registro": "registrar_usuario",
    "Login": "login_usuario",
    "Análisis de foto": "analizar_foto",
}


def main():
    coverage_path = Path("coverage.json")
    source_path = Path("main.py")
    if not coverage_path.exists() or not source_path.exists():
        raise SystemExit("Falta coverage.json o main.py; ejecuta pytest con cobertura primero.")

    report = json.loads(coverage_path.read_text(encoding="utf-8"))
    file_data = report["files"].get("main.py")
    if file_data is None:
        raise SystemExit("coverage.json no contiene el informe de main.py.")

    tree = ast.parse(source_path.read_text(encoding="utf-8"))
    functions = {
        node.name: node
        for node in ast.walk(tree)
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))
    }

    executed = set(file_data["executed_lines"])
    missing = set(file_data["missing_lines"])
    executable = executed | missing
    executed_branches = [tuple(arc) for arc in file_data.get("executed_branches", [])]
    missing_branches = [tuple(arc) for arc in file_data.get("missing_branches", [])]

    failed = []
    print("Cobertura por endpoint (líneas ejecutables del cuerpo de cada función):")
    for label, function_name in RUTAS.items():
        node = functions.get(function_name)
        if node is None:
            raise SystemExit(f"No se encontró la función {function_name} en main.py.")

        start = node.body[0].lineno
        end = node.end_lineno
        lines = {line for line in executable if start <= line <= end}
        covered = lines & executed
        line_percent = 100 * len(covered) / len(lines) if lines else 100

        branch_arcs = [
            arc
            for arc in executed_branches + missing_branches
            if start <= arc[0] <= end
        ]
        covered_arcs = [
            arc
            for arc in executed_branches
            if start <= arc[0] <= end
        ]
        branch_percent = (
            100 * len(covered_arcs) / len(branch_arcs) if branch_arcs else 100
        )

        print(
            f"- {label}: {line_percent:.1f}% de líneas "
            f"({len(covered)}/{len(lines)}); "
            f"ramas: {branch_percent:.1f}% "
            f"({len(covered_arcs)}/{len(branch_arcs)})"
        )
        if line_percent < 80:
            failed.append(label)

    if failed:
        print("No se alcanzó el 80% en: " + ", ".join(failed))
        return 1

    print("Los tres endpoints alcanzan al menos 80% de cobertura de líneas.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
