#version 300 es

uniform mat3 u_matrix;
uniform float u_min_width_world;

in vec2 a_position;
in vec4 a_color;
in float a_cap_region;
in vec2 a_center;
in vec2 a_dir;
in float a_half_width;

out vec2 v_linespace;
out float v_cap_region;
out vec4 v_color;

vec2 c_linespace[6] = vec2[](
    // first triangle
    vec2(-1, -1),
    vec2( 1, -1),
    vec2(-1,  1),
    // second triangle
    vec2(-1,  1),
    vec2( 1, -1),
    vec2( 1,  1)
);

void main() {
    int triangle_vertex_num = int(gl_VertexID % 6);

    v_linespace = c_linespace[triangle_vertex_num];
    v_cap_region = a_cap_region;

    vec2 position = a_position;

    // Widen sub-pixel strokes across their width so that thin lines
    // (for example a 0.05mm Edge.Cuts outline) stay visible when zoomed out.
    // Only the perpendicular extent and the caps grow; the segment's length
    // along a_dir is preserved. Circles don't provide a_half_width (defaults
    // to 0), so they're unaffected.
    if (a_half_width > 0.0) {
        float half_width = max(a_half_width, 0.5 * u_min_width_world);
        float extra = half_width - a_half_width;
        vec2 offset = a_position - a_center;
        float along = dot(offset, a_dir);
        vec2 across = offset - a_dir * along;
        float across_scale = half_width / a_half_width;
        float new_along = along + sign(along) * extra;
        position = a_center + a_dir * new_along + across * across_scale;
    }

    gl_Position = vec4((u_matrix * vec3(position, 1)).xy, 0, 1);

    v_color = a_color;
}